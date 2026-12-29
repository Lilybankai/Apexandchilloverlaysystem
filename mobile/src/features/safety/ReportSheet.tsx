/** Tell the league about a person, a setup or an answer. With `who`, blocking them is offered in the same place. */
import { useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Muted, Strong } from '@/components/ui';
import { errorText } from '@/lib/data';
import { colors } from '@/theme';
import { Bad, Chip, Field, Sheet, Wrap } from '../team/parts';
import { useBlock, useBlocked, useReport, type Who } from './data';
import { REASONS, subjectLine, type Subject } from './words';

export function ReportSheet({ subject, who, onClose }: { subject: Subject; who?: Who; onClose: () => void }) {
  const [reason, setReason] = useState<string | null>(null), [note, setNote] = useState('');
  const report = useReport(), block = useBlock(), blocked = useBlocked();
  return (
    <Sheet open title={report.isSuccess ? 'Report sent' : 'Report'} sub={subjectLine(subject)} onClose={onClose}>
      {report.isSuccess ? (
        <Body color={colors.text2}>Thank you. The people who run Apex will look at it, and the other person is not told.</Body>
      ) : (
        <View style={{ gap: 14 }}>
          <Wrap>{REASONS[subject.kind].map((r) => <Chip key={r} label={r} on={reason === r} onPress={() => setReason(r)} />)}</Wrap>
          <Field value={note} onChangeText={setNote} multiline maxLength={1000} accessibilityLabel="Anything to add" placeholder="Anything to add? You can leave this empty." style={{ minHeight: 84, paddingVertical: 12, textAlignVertical: 'top' }} />
          <Bad text={report.error ? errorText(report.error) : null} />
          <Button label="Send report" disabled={!reason} busy={report.isPending} onPress={() => report.mutate({ subject, reason: reason!, note })} />
        </View>
      )}
      {who && blocked.data?.ready ? (
        <View style={{ marginTop: 24, gap: 6 }}>
          {block.isSuccess ? <Strong color={colors.green}>{`${who.name} is blocked`}</Strong> : (
            <Button kind="outline" label={`Block ${who.name}`} busy={block.isPending} onPress={() => block.mutate({ who, on: true })} />
          )}
          <Muted size={14}>{block.isSuccess ? 'Unblock them under Account, People.' : 'They cannot send you pit calls or messages, and you will not see their setups.'}</Muted>
          <Bad text={block.error ? errorText(block.error) : null} />
        </View>
      ) : null}
    </Sheet>
  );
}
