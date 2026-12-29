/** Ask the engineer: a button on the pit wall, and the sheet it opens. */
import { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Icon, Medium, Muted, Num, Strong, tap } from '@/components/ui';
import { ReportSheet } from '@/features/safety/ReportSheet';
import { useAuth } from '@/lib/auth';
import { useSendCommand } from '@/lib/companion';
import { errorText, isDemo } from '@/lib/data';
import { ago, known } from '@/lib/format';
import { usePref } from '@/lib/store';
import { colors, gutter, radius } from '@/theme';
import type { Target } from '../team/BoxCall';
import { firstName, type GapTrend, type Payload } from '../team/model';
import { Bad, Chip, Field, Wrap } from '../team/parts';
import { ask, markSent, useTalk } from './ask';
import { canAsk } from './summary';
import { canRetry, FAIL_TEXT, localAnswer, MAX_MESSAGE, MAX_QUESTION, messageProblem, readable, suggestions, type Exchange } from './talk';

const LOW = 20;
type Props = {
  p: Payload; /** Seconds since the car was last heard. */ age: number; trend: GapTrend; target: Target;
  /** Messages to the driver are not switched on. */ off: boolean;
};

export function AskEngineer(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ paddingHorizontal: gutter, paddingVertical: 12 }}>
      <Button kind="outline" label="Ask the engineer" onPress={() => setOpen(true)} />
      {open ? <AskSheet {...props} onClose={() => setOpen(false)} /> : null}
    </View>
  );
}

function AskSheet({ p, age, trend, target, off, onClose }: Props & { onClose: () => void }) {
  const inset = useSafeAreaInsets();
  const { userId } = useAuth();
  const scroll = useRef<ScrollViewInstance>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState<Exchange | null>(null);
  // Agreed once for each account, before the first question that leaves for an AI company.
  const [agreed, setAgreed, loaded] = usePref(`engineer.ai.${userId}`, false);
  const [held, setHeld] = useState<{ q: string; retry?: number } | null>(null);
  const [reporting, setReporting] = useState<Exchange | null>(null);
  const car = p.car, driver = car?.driverName || target.name, name = firstName(driver);
  // By car, so the conversation carries on through a driver swap.
  const key = [userId, p.session?.track, car?.carNumber || target.userId].join('|');
  const talk = useTalk(key);
  const live = canAsk(p, age), busy = talk.some((x) => x.state === 'pending');
  const left = talk.findLast((x) => x.remaining !== undefined)?.remaining;
  const ready = live && !busy;

  const go = (question: string, retry?: number, yes = agreed) => {
    const q = question.trim();
    if (!ready || !loaded || q.length < 3) return;
    if (!yes && !isDemo() && !localAnswer(q, { p, age, trend })) { setHeld({ q, retry }); return; }
    setHeld(null);
    if (retry === undefined && q === text.trim()) setText('');
    void ask(key, q, { p, age, trend, driver }, retry);
  };
  const pos = known(car?.classPosition) && car.classPosition > 0 ? `, P${car.classPosition} in class` : '';
  const chips = suggestions({ p, age, trend }).map((q) => <Chip key={q} label={q} onPress={() => go(q)} />);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(3,5,10,0.7)' }} />
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 680, height: '88%', alignSelf: 'center', backgroundColor: colors.panel, borderTopWidth: 1, borderColor: colors.lineStrong, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingLeft: gutter, paddingRight: 8, paddingTop: 12, paddingBottom: 10, borderBottomWidth: 1, borderColor: colors.line }}>
            <View style={{ flex: 1, paddingTop: 6 }}>
              <Num accessibilityRole="header" size={24}>Ask the engineer</Num>
              <Muted numberOfLines={1}>About {target.me ? 'your car' : name}{car?.carNumber ? `, #${car.carNumber}` : ''}{pos}</Muted>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Icon d="M6 6l12 12M18 6 6 18" color={colors.muted} />
            </Pressable>
          </View>

          <ScrollView ref={scroll} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" onContentSizeChange={() => { if (talk.length) scroll.current?.scrollToEnd({ animated: true }); }}
            contentContainerStyle={{ paddingHorizontal: gutter, paddingVertical: 16, gap: 22 }}>
            {!target.me ? <Muted>Answers are worded for the driver, so “you” means {name}.</Muted>
              : !talk.length ? <Muted>Fuel, tyres, gaps, rivals, weather. Answers come from your car as it is now.</Muted> : null}
            {!talk.length && live ? <Wrap>{chips}</Wrap> : null}
            {talk.map((x) => (
              <Entry key={x.id} x={x} name={target.me ? null : name} onRetry={ready ? () => go(x.question, x.id) : null} onSend={off ? null : () => setSending(x)} onReport={() => setReporting(x)} />
            ))}
          </ScrollView>

          <View style={{ borderTopWidth: 1, borderColor: colors.line, paddingTop: 10, paddingBottom: 12 + inset.bottom }}>
            {held ? (
              <View style={{ paddingHorizontal: gutter, gap: 10 }}>
                <Strong accessibilityRole="header">This one needs AI</Strong>
                <Muted color={colors.text2}>Your question, the race data on this screen and the driver’s first name go to OpenAI, through a service called OpenRouter, to write the answer. We keep the question to improve the engineer. AI can be wrong.</Muted>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Button kind="outline" label="Not now" onPress={() => setHeld(null)} style={{ flex: 1 }} />
                  <Button label="Agree and ask" disabled={!ready} onPress={() => { setAgreed(true); go(held.q, held.retry, true); }} style={{ flex: 1 }} />
                </View>
                <Muted size={14}>Simple questions about fuel, tyres and gaps are answered on your phone without it.</Muted>
              </View>
            ) : sending && !target.me ? <SendBox key={sending.id} answer={readable(sending.answer!)} name={name} to={target.userId} onClose={() => setSending(null)} onSent={() => { markSent(key, sending.id); setSending(null); }} /> : (
              <>
                {live ? talk.length ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingHorizontal: gutter }} style={{ flexGrow: 0, opacity: busy ? 0.5 : 1 }}>
                    {chips}
                  </ScrollView>
                ) : null : (
                  <Medium accessibilityLiveRegion="polite" color={colors.red} style={{ paddingHorizontal: gutter }}>
                    The car’s signal is old, last heard {ago(age)}. You can ask again when it is back.
                  </Medium>
                )}
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, paddingHorizontal: gutter }}>
                  <Field style={{ flex: 1, minWidth: 0 }} value={text} onChangeText={setText} maxLength={MAX_QUESTION} placeholder="Can we make it on fuel?" accessibilityLabel="Your question"
                    returnKeyType="send" submitBehavior="submit" onSubmitEditing={() => go(text)} />
                  <Button label="Ask" disabled={!ready || text.trim().length < 3} onPress={() => go(text)} style={{ minWidth: 72 }} />
                </View>
                {left !== undefined && left <= LOW ? <Muted size={14} style={{ paddingHorizontal: gutter, marginTop: 6 }}>{left === 1 ? '1 question' : `${left} questions`} left this month</Muted> : null}
              </>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
      {reporting ? <ReportSheet subject={{ kind: 'answer', question: reporting.question, answer: reporting.answer ?? '' }} onClose={() => setReporting(null)} /> : null}
    </Modal>
  );
}

/** `name`: the driver to send to, null when the car is mine. */
function Entry({ x, name, onRetry, onSend, onReport }: { x: Exchange; name: string | null; onRetry: (() => void) | null; onSend: (() => void) | null; onReport: () => void }) {
  return (
    <View style={{ gap: 6 }}>
      <Muted size={16}>{x.question}</Muted>
      {x.state === 'pending' ? (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 }}>
          <ActivityIndicator color={colors.cyan} />
          <Medium color={colors.text2}>Asking the engineer</Medium>
        </View>
      ) : x.state === 'failed' ? (
        <>
          <Medium accessibilityLiveRegion="polite" color={colors.amber}>{FAIL_TEXT[x.fail!]}</Medium>
          {onRetry && canRetry(x.fail!) ? <Wrap><Chip label="Try again" onPress={onRetry} /></Wrap> : null}
        </>
      ) : (
        <>
          <Strong accessibilityLiveRegion="polite" size={22} selectable>{readable(x.answer!)}</Strong>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 14, minHeight: 44 }}>
            <Muted size={14}>{ago((Date.now() - x.answeredAt!) / 1000)}</Muted>
            {name && x.sentAt ? <Muted size={14} color={colors.green}>Sent to {name}</Muted> : name && onSend ? (
              <Pressable accessibilityRole="button" onPress={() => { tap(); onSend(); }} style={{ minHeight: 44, justifyContent: 'center' }}>
                <Strong size={16} color={colors.cyan}>Send to {name}</Strong>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel="Report this answer" onPress={() => { tap(); onReport(); }} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Muted size={16}>Report</Muted>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

function SendBox({ answer, name, to, onClose, onSent }: { answer: string; name: string; to: string; onClose: () => void; onSent: () => void }) {
  const [text, setText] = useState(answer);
  const send = useSendCommand();
  const problem = messageProblem(text), n = text.trim().length;
  return (
    <View style={{ paddingHorizontal: gutter }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
        <Muted>Message to {name}</Muted>
        <Muted color={problem ? colors.amber : colors.muted}>{n} of {MAX_MESSAGE}</Muted>
      </View>
      <Field value={text} onChangeText={setText} multiline accessibilityLabel={`Message to ${name}`} style={{ minHeight: 92, maxHeight: 120, paddingVertical: 12, textAlignVertical: 'top' }} />
      <Bad text={problem ?? (send.error ? errorText(send.error) : null)} />
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        <Button kind="outline" label="Cancel" disabled={send.isPending} onPress={onClose} style={{ flex: 1 }} />
        <Button label="Send" busy={send.isPending} disabled={!n || !!problem} style={{ flex: 1 }}
          onPress={() => send.mutate({ kind: 'message', payload: { text: text.trim() }, to }, { onSuccess: onSent })} />
      </View>
    </View>
  );
}
