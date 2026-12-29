/** Nobody driving, no team yet, and choosing whose car to watch. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Share, View } from 'react-native';
import { Button, Card, LiveDot, Medium, Muted, Num, Strong } from '@/components/ui';
import { errorText, rpc, source } from '@/lib/data';
import { ago } from '@/lib/format';
import { colors } from '@/theme';
import { teamsKey, type LastKnown, type Team } from './live';
import { firstName, teamCode } from './model';
import { Bad, Chip, Field, H2, Wrap } from './parts';

export function SourcePicker({ teams, team, onPick, drivers, pinned, onPin }: {
  teams: Team[]; team: Team | null; onPick: (id: string) => void;
  drivers?: { user_id: string; name: string }[]; pinned?: string | null; onPin?: (id: string | null) => void;
}) {
  if (!teams.length) return null;
  return (
    <View>
      <H2>Showing</H2>
      <Wrap>
        {teams.map((t) => <Chip key={t.id} label={t.name} on={t.id === team?.id} onPress={() => onPick(t.id)} />)}
        <Chip label="My car" on={!team} onPress={() => onPick('me')} />
      </Wrap>
      {drivers && drivers.length > 1 && onPin ? (
        <View style={{ marginTop: 14 }}>
          <H2>More than one of you is driving</H2>
          <Wrap>{drivers.map((d) => <Chip key={d.user_id} label={d.name} on={pinned === d.user_id} onPress={() => onPin(pinned === d.user_id ? null : d.user_id)} />)}</Wrap>
        </View>
      ) : null}
    </View>
  );
}

export function Quiet({ team, last, next, userId, now }: { team: Team | null; last: LastKnown | null; next: string | null; userId: string | null; now: number }) {
  return (
    <View style={{ gap: 20 }}>
      <View>
        <Num size={34}>{team ? 'Nobody is driving' : 'You are not driving'}</Num>
        <Muted style={{ marginTop: 4 }}>{team ? 'The pit wall fills itself in when a teammate goes on track with Apex open on their PC.' : 'Your car shows here when you go on track with Apex open on your PC.'}</Muted>
      </View>
      {next ? <Strong>{next}</Strong> : null}
      {last ? (
        <Card>
          <Muted size={14}>Last seen {ago((now - last.at) / 1000)}</Muted>
          <Strong style={{ marginTop: 2 }}>{[`${firstName(last.name)}${last.car ? ` in #${last.car}` : ''}`, last.pos && last.pos > 0 ? `P${last.pos}` : null].filter(Boolean).join(', ')}</Strong>
          {last.track ? <Muted>{last.track}</Muted> : null}
        </Card>
      ) : null}
      {team ? <Roster team={team} userId={userId} /> : null}
    </View>
  );
}
function Roster({ team, userId }: { team: Team; userId: string | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <View>
      <H2>{team.name}</H2>
      {team.members.map((m) => (
        <View key={m.user_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.line }}>
          <LiveDot color={colors.lineStrong} />
          <Medium style={{ flex: 1 }} numberOfLines={1}>{m.user_id === userId ? 'You' : m.name}</Medium>
          {m.role === 'owner' ? <Muted>Owner</Muted> : null}
        </View>
      ))}
      <View style={{ marginTop: 16 }}>
        <Muted>Invite code</Muted>
        <Num size={30} selectable style={{ letterSpacing: 1 }}>{team.invite_code}</Num>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <Button kind={copied ? 'done' : 'outline'} label={copied ? 'Copied' : 'Copy code'} style={{ flex: 1 }}
            onPress={() => { void Clipboard.setStringAsync(team.invite_code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }); }} />
          <Button kind="outline" label="Share" style={{ flex: 1 }}
            onPress={() => { void Share.share({ message: `Join "${team.name}" on Apex AIO. Open the Team tab, choose Join with a code, and enter ${team.invite_code}` }).catch(() => {}); }} />
        </View>
      </View>
    </View>
  );
}

const REASON: Record<string, string> = {
  name_too_short: 'Give the team a name of 2 to 40 letters.', too_many_owned: 'You already own as many teams as you can.', too_many_teams: 'You are in as many teams as you can be. Leave one first.',
  not_found: 'No team has that code. Check it with whoever shared it.', team_full: 'That team is full.',
};
export function JoinTeam({ onJoined }: { onJoined: (id: string) => void }) {
  const qc = useQueryClient();
  const [code, setCode] = useState(''), [name, setName] = useState('');
  const go = useMutation({
    mutationFn: (a: { fn: 'join_team' | 'create_team'; args: Record<string, string> }) => source<string | null>({
      demo: () => { throw new Error('This is the demo. Sign in to join a team.'); },
      live: async () => {
        const r = await rpc<{ ok: boolean; reason?: string; id?: string }>(a.fn, a.args);
        if (!r.ok) throw new Error(REASON[r.reason ?? ''] ?? 'That did not work. Try again.');
        return r.id ?? null;
      },
    }),
    onSuccess: (id) => { setCode(''); setName(''); void qc.invalidateQueries({ queryKey: teamsKey }); if (id) onJoined(id); },
  });
  const ok = teamCode(code);
  return (
    <View style={{ gap: 20 }}>
      <View>
        <H2>Join a team with a code</H2>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field style={{ flex: 1, minWidth: 0 }} value={code} onChangeText={setCode} placeholder="APX-XXXXXX" autoCapitalize="characters" autoCorrect={false} maxLength={12} accessibilityLabel="Team code" />
          <Button label="Join" disabled={!ok} busy={go.isPending && go.variables?.fn === 'join_team'} onPress={() => go.mutate({ fn: 'join_team', args: { p_code: ok } })} style={{ minWidth: 84 }} />
        </View>
      </View>
      <View>
        <H2>Or start one</H2>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field style={{ flex: 1, minWidth: 0 }} value={name} onChangeText={setName} placeholder="Team name" maxLength={40} accessibilityLabel="Team name" />
          <Button kind="outline" label="Create" disabled={name.trim().length < 2} busy={go.isPending && go.variables?.fn === 'create_team'} onPress={() => go.mutate({ fn: 'create_team', args: { p_name: name.trim() } })} style={{ minWidth: 84 }} />
        </View>
      </View>
      {go.error ? <Bad text={errorText(go.error)} /> : null}
    </View>
  );
}
