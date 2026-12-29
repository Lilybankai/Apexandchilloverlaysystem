/** The box-call strip, the sheet that writes the call, and quick messages. */
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button, Icon, Medium, Muted, Num, Strong, tap } from '@/components/ui';
import { useAnswerCommand, useSendCommand, type Command, type CommandStatus, type PitJob } from '@/lib/companion';
import { ApiError, errorText } from '@/lib/data';
import { ago } from '@/lib/format';
import { colors, gutter, radius } from '@/theme';
import { boxText, firstName, jobsText, JOB_WORDS, sortJobs, type Suggestion } from './model';
import { Bad, Chip, Field, H2, Sheet, Wrap } from './parts';

export type Target = { userId: string; name: string; me: boolean };
const WORD: Record<CommandStatus, string> = {
  pending: 'Sent', delivered: 'Delivered', done: 'Seen', confirmed: 'Confirmed', declined: "Can't do it", failed: 'Did not arrive', expired: 'No answer', superseded: 'Replaced',
};
const FRESH_MS = 10 * 60_000;
const MESSAGES = ['Good pace, keep it there', 'Save energy', 'Push now', 'Car behind is closing', 'Rain is coming', 'Mind the track limits'];
const NOT_ON = 'Calls to the driver are not switched on yet. Tell them on voice for now.';
const call = (c: Command) => {
  const p = c.payload as { inLaps?: number; jobs?: PitJob[]; note?: string };
  return { title: boxText(p.inLaps ?? 0), sub: [jobsText(p.jobs ?? []), p.note].filter(Boolean).join('. ') };
};
const offText = (e: unknown) => (e instanceof ApiError && e.kind === 'not_deployed' ? NOT_ON : e ? errorText(e) : null);

export function BoxCall({ suggestion, target, commands, off, now, stale, changed, onSent, pitLine }: {
  suggestion: Suggestion; target: Target; commands: Command[]; off: boolean; now: number; stale: boolean;
  /** The repair switch moved since the last call went out. */
  changed: boolean; onSent: () => void;
  pitLine: string | null;
}) {
  const [open, setOpen] = useState(false);
  const answer = useAnswerCommand();
  const recent = commands.filter((c) => c.kind === 'pit_call' && c.to_user === target.userId && c.status !== 'superseded' && now - Date.parse(c.created_at) < FRESH_MS);
  const forMe = target.me ? recent.find((c) => c.status === 'pending' || c.status === 'delivered') : undefined;
  const sent = recent[0];
  const showSent = !forMe && !!sent && !changed;
  const c = forMe ?? (showSent ? sent : undefined);
  const text = pitLine ? { title: 'In the pits', sub: pitLine } : c ? call(c) : { title: suggestion.title, sub: suggestion.sub };
  const status = c && !forMe && !pitLine ? `${WORD[c.status]}${c.status === 'pending' || c.status === 'delivered' ? `, ${ago((now - Date.parse(c.created_at)) / 1000)}` : ''}` : null;

  return (
    <>
      <LinearGradient colors={colors.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ paddingHorizontal: gutter, paddingVertical: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
            <Num size={28} color="#fff">{text.title}</Num>
            <Medium color="#fff" style={{ marginTop: 2 }}>{text.sub}</Medium>
            {status ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                {c!.status === 'confirmed' ? <Icon d="m5 12 5 5 9-10" size={16} color="#fff" width={3} /> : null}
                <Strong size={15} color="#fff">{status}</Strong>
              </View>
            ) : null}
          </View>
          {!forMe && !pitLine ? <Button kind="dark" label={showSent ? 'Change' : 'Call it'} disabled={off || stale} onPress={() => setOpen(true)} style={{ minWidth: 104 }} /> : null}
        </View>
        {forMe ? (
          <>
            <Medium size={15} color="#fff" style={{ marginTop: 6 }}>From {forMe.from_user === target.userId ? 'you' : forMe.from_name}</Medium>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <Button kind="dark" label="Confirm" busy={answer.isPending} onPress={() => answer.mutate({ id: forMe.id, status: 'confirmed' })} style={{ flex: 1 }} />
              <Button kind="dark" label="Can't do it" disabled={answer.isPending} onPress={() => answer.mutate({ id: forMe.id, status: 'declined' })} style={{ flex: 1 }} />
            </View>
          </>
        ) : null}
        {answer.error ? <Medium size={14} color="#fff" style={{ marginTop: 8 }}>{errorText(answer.error)}</Medium> : null}
      </LinearGradient>
      {off ? <Muted size={14} style={{ paddingHorizontal: gutter, paddingTop: 8 }}>{NOT_ON}</Muted> : null}
      {open ? <Composer suggestion={suggestion} target={target} onClose={() => setOpen(false)} onSent={() => { setOpen(false); onSent(); }} /> : null}
    </>
  );
}

function Composer({ suggestion, target, onClose, onSent }: { suggestion: Suggestion; target: Target; onClose: () => void; onSent: () => void }) {
  const [laps, setLaps] = useState(suggestion.inLaps);
  const [jobs, setJobs] = useState<PitJob[]>(suggestion.jobs);
  const [note, setNote] = useState('');
  const send = useSendCommand();
  const toggle = (j: PitJob) => setJobs((v) => {
    if (v.includes(j)) return v.filter((x) => x !== j);
    // Repair and no repair cannot both be asked for.
    return sortJobs([...v.filter((x) => !(j === 'repair' && x === 'no_repair') && !(j === 'no_repair' && x === 'repair')), j]);
  });
  const step = (label: string, d: string, by: number) => {
    const no = laps + by < 0 || laps + by > 50;
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={no} onPress={() => { tap(); setLaps((n) => n + by); }}
        style={{ width: 56, height: 56, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center', opacity: no ? 0.4 : 1 }}>
        <Icon d={d} size={22} width={2.5} />
      </Pressable>
    );
  };
  const who = target.me ? 'my PC' : firstName(target.name);
  return (
    <Sheet open title="Call the stop" sub={`Shown and spoken on ${target.me ? 'your PC' : `${who}'s PC`}. It does not touch the car or its pit menu.`} onClose={onClose}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {step('One lap sooner', 'M5 12h14', -1)}
        <Num size={30} style={{ flex: 1, textAlign: 'center' }} accessibilityLiveRegion="polite">{boxText(laps)}</Num>
        {step('One lap later', 'M5 12h14M12 5v14', 1)}
      </View>
      <View style={{ height: 18 }} />
      <H2>Jobs</H2>
      <Wrap>
        {(['energy', 'fuel', 'tyres', 'repair', 'no_repair', 'swap'] as PitJob[]).map((j) => {
          const t = JOB_WORDS[j];
          return <Chip key={j} multi label={t[0]!.toUpperCase() + t.slice(1)} on={jobs.includes(j)} onPress={() => toggle(j)} />;
        })}
      </Wrap>
      <View style={{ height: 18 }} />
      <H2>Note, if you need one</H2>
      <Field value={note} onChangeText={setNote} maxLength={80} placeholder="Medium tyres, watch the exit" accessibilityLabel="Note for the driver" returnKeyType="done" />
      <Bad text={offText(send.error)} />
      <Button style={{ marginTop: 18 }} label={`Send to ${who}`} busy={send.isPending} disabled={!jobs.length}
        onPress={() => send.mutate({ kind: 'pit_call', payload: { inLaps: laps, jobs, ...(note.trim() ? { note: note.trim() } : {}) }, to: target.me ? null : target.userId }, { onSuccess: onSent })} />
    </Sheet>
  );
}

export function Messages({ target, commands, off, now }: { target: Target; commands: Command[]; off: boolean; now: number }) {
  const [text, setText] = useState('');
  const send = useSendCommand();
  const go = (t: string) => { const v = t.trim(); if (v && !send.isPending) send.mutate({ kind: 'message', payload: { text: v }, to: target.me ? null : target.userId }, { onSuccess: () => setText((x) => (x.trim() === v ? '' : x)) }); };
  const last = commands.filter((c) => c.kind === 'message' && c.to_user === target.userId && now - Date.parse(c.created_at) < FRESH_MS).slice(0, 3);
  return (
    <View>
      <H2>{target.me ? 'Message my PC' : `Message ${firstName(target.name)}`}</H2>
      {off ? <Muted>{NOT_ON}</Muted> : (
        <>
          <Wrap>{MESSAGES.map((m) => <Chip key={m} label={m} onPress={() => go(m)} />)}</Wrap>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            <Field style={{ flex: 1, minWidth: 0 }} value={text} onChangeText={setText} maxLength={120} placeholder="Type a message" accessibilityLabel="Message" returnKeyType="send" onSubmitEditing={() => go(text)} />
            <Button kind="outline" label="Send" busy={send.isPending} disabled={!text.trim()} onPress={() => go(text)} style={{ minWidth: 84 }} />
          </View>
          <Bad text={offText(send.error)} />
          {last.map((c) => (
            <View key={c.id} style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>
              <Medium size={15} style={{ flex: 1 }}>{String((c.payload as { text?: string }).text ?? '')}</Medium>
              <Muted color={c.status === 'expired' || c.status === 'failed' ? colors.amber : colors.muted}>{WORD[c.status]}</Muted>
            </View>
          ))}
        </>
      )}
    </View>
  );
}
