import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Body, Button, Empty, Icon, icons, LinkRow, Loading, Medium, Muted, Num, Strong, tap } from '@/components/ui';
import { ReportSheet } from '@/features/safety/ReportSheet';
import { errorText } from '@/lib/data';
import { dayLabel, lapTime } from '@/lib/format';
import { colors, radius } from '@/theme';
import { useMyLaps, useRate, useSetupFile } from './data';
import { InstallButton, InstallNote, useInstall } from './InstallButton';
import { apply, ALL, myLapFor, ratingText, type Install, type Setup } from './logic';
import { Sheet } from './Sheet';
import { byTab, diffSetups, readSetup, type Part, type Row } from './values';

const Head = ({ children }: { children: string }) => <Num accessibilityRole="header" size={20} style={{ marginTop: 26, marginBottom: 6 }}>{children}</Num>;

function Parts({ parts, right = false }: { parts: Part[] | null; right?: boolean }) {
  if (!parts) return <Muted style={right && { textAlign: 'right' }}>–</Muted>;
  return <View style={right ? { alignItems: 'flex-end' } : undefined}>{parts.map((p) => (
    <Body key={p.at} size={15} style={right && { textAlign: 'right' }}>{p.at ? <Muted size={14}>{p.at} </Muted> : null}{p.text}</Body>
  ))}</View>;
}
function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12, paddingVertical: 11, borderBottomWidth: 1, borderColor: colors.line, alignItems: 'center' }}>
      <View style={{ flex: 1 }}><Medium>{label}</Medium>{sub ? <Muted size={14}>{sub}</Muted> : null}</View>
      <Num size={20}>{value}</Num>
    </View>
  );
}
function Values({ rows }: { rows: Row[] }) {
  const [open, setOpen] = useState<string[]>([]);
  return byTab(rows).map(({ tab, sections }) => {
    const on = open.includes(tab);
    return (
      <View key={tab} style={{ borderBottomWidth: 1, borderColor: colors.line }}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: on }} aria-expanded={on} onPress={() => { tap(); setOpen(on ? open.filter((t) => t !== tab) : [...open, tab]); }}
          style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Strong style={{ flex: 1 }}>{tab}</Strong>
          <Muted>{sections.reduce((n, s) => n + s.rows.length, 0)}</Muted>
          <View style={{ transform: [{ rotate: on ? '90deg' : '0deg' }] }}><Icon d={icons.chevron} size={16} color={colors.muted} /></View>
        </Pressable>
        {on ? sections.map((s) => (
          <View key={s.section} style={{ paddingBottom: 14 }}>
            <Muted size={14} style={{ marginBottom: 2 }}>{s.section}</Muted>
            {s.rows.map((r) => (
              <View key={r.key} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 6 }}>
                <Body color={colors.text2} style={{ flex: 1 }}>{r.label}</Body>
                <View style={{ flexShrink: 0, maxWidth: '60%' }}><Parts parts={r.parts} right /></View>
              </View>
            ))}
          </View>
        )) : null}
      </View>
    );
  });
}
function Stars({ s, unlocked }: { s: Setup; unlocked: boolean }) {
  const laps = useMyLaps(unlocked && !s.mine);
  const rate = useRate();
  if (s.mine) return <Muted>This one is yours, so other drivers rate it.</Muted>;
  if (!unlocked) return <Muted>Send it to your PC first. You can rate it once it is installed.</Muted>;
  const now = rate.isPending ? rate.variables.stars : s.myStars ?? 0;
  return (
    <View>
      <View style={{ flexDirection: 'row', marginLeft: -8 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} accessibilityRole="button" accessibilityLabel={`${n} ${n === 1 ? 'star' : 'stars'}`} accessibilityState={{ selected: n === now, disabled: rate.isPending }}
            disabled={rate.isPending || laps.isLoading} onPress={() => { tap(); rate.mutate({ setup: s, stars: n, lapMs: myLapFor(s, laps.data ?? []) }); }}
            style={{ width: 50, height: 50, alignItems: 'center', justifyContent: 'center' }}>
            <Num size={34} color={n <= now ? colors.amber : colors.lineStrong}>★</Num>
          </Pressable>
        ))}
      </View>
      {rate.isError ? <Muted color={colors.red}>{errorText(rate.error)}</Muted> : <Muted accessibilityLiveRegion="polite">{rate.isPending ? 'Saving' : s.myStars ? `You gave it ${s.myStars} out of 5. Tap to change it.` : 'How good is it? Other drivers see the average.'}</Muted>}
    </View>
  );
}

function Compare({ a, b }: { a: Setup; b: Setup }) {
  const fa = useSetupFile(a.id), fb = useSetupFile(b.id);
  if (fa.isLoading || fb.isLoading) return <Loading label="Loading both setups" />;
  if (fa.data === undefined || fb.data === undefined) return <Empty title="Could not load both setups" body={errorText(fa.error ?? fb.error)} action="Try again" onAction={() => { void fa.refetch(); void fb.refetch(); }} />;
  const ra = readSetup(fa.data), rb = readSetup(fb.data);
  if (!ra.length || !rb.length) return <Empty title="Nothing to compare" body="One of these setups has no readable values." />;
  const rows = diffSetups(ra, rb);
  if (!rows.length) return <Empty title="No differences" body="These two setups have the same values." />;
  return (
    <View>
      <Muted style={{ marginBottom: 12 }}>{rows.length === 1 ? 'One setting is' : `${rows.length} settings are`} different. Everything else is the same.</Muted>
      <View style={{ flexDirection: 'row', gap: 14, paddingBottom: 10, borderBottomWidth: 1, borderColor: colors.lineStrong }}>
        {[a, b].map((s, i) => (
          <View key={s.id} style={{ flex: 1, borderTopWidth: 3, borderColor: i ? colors.violetText : colors.cyan, paddingTop: 8 }}>
            <Strong size={16} numberOfLines={2}>{s.title}</Strong>
            <Muted size={14} numberOfLines={1}>{s.mine ? 'You' : s.ownerName}</Muted>
            <Muted size={14}>{s.bestLapMs ? lapTime(s.bestLapMs) : 'No lap'}{a.trackName !== b.trackName ? `, ${s.track}` : ''}</Muted>
          </View>
        ))}
      </View>
      {rows.map((r) => (
        <View key={r.key} style={{ paddingVertical: 11, borderBottomWidth: 1, borderColor: colors.line }}>
          <Muted size={14} style={{ marginBottom: 3 }}>{/^(Diff|Third)/.test(r.section) ? `${r.section}: ${r.label.toLowerCase()}` : r.label}</Muted>
          <View style={{ flexDirection: 'row', gap: 14 }}><View style={{ flex: 1 }}><Parts parts={r.a} /></View><View style={{ flex: 1 }}><Parts parts={r.b} /></View></View>
        </View>
      ))}
    </View>
  );
}

/** One setup. Comparing happens inside the same sheet: pick another for the same car, then see what differs. */
export function DetailSheet({ s, rows, install, off, onClose }: { s: Setup; rows: Setup[]; install: Install; off: boolean; onClose: () => void }) {
  const [page, setPage] = useState<'detail' | 'pick' | 'compare'>('detail');
  const [other, setOther] = useState<Setup | null>(null);
  const [reporting, setReporting] = useState(false);
  const it = useInstall(s, install, off);
  const file = useSetupFile(s.id);
  const values = file.data === undefined ? null : readSetup(file.data);
  const same = s.carName ? apply(rows, { ...ALL, car: s.carName }).filter((x) => x.id !== s.id).sort((x, y) => Number(y.track === s.track) - Number(x.track === s.track)) : [];
  const r = ratingText(s, Date.now());
  const back = page === 'compare' ? () => setPage('pick') : page === 'pick' ? () => setPage('detail') : undefined;

  return (
    <Sheet open title={page === 'detail' ? s.title : page === 'pick' ? 'Compare with' : 'What is different'} scrollKey={page} onClose={onClose} onBack={back}
      footer={page === 'detail' ? (
        <View>
          <InstallButton it={it} name={s.title} />
          <InstallNote it={it} always />
          {install.state === 'done' && !it.busy ? <Button kind="outline" label="Send again" disabled={off} onPress={it.go} style={{ marginTop: 10 }} /> : null}
        </View>
      ) : undefined}>
      {page === 'pick' ? (
        <View>
          <Muted style={{ marginBottom: 6 }}>Setups for the {s.carName}.</Muted>
          {same.map((x, i) => <LinkRow key={x.id} last={i === same.length - 1} title={x.title} sub={[x.mine ? 'You' : x.ownerName, x.track, x.bestLapMs ? lapTime(x.bestLapMs) : ''].filter(Boolean).join(', ')} right={<Icon d={icons.chevron} size={18} color={colors.muted} />} onPress={() => { setOther(x); setPage('compare'); }} />)}
        </View>
      ) : page === 'compare' && other ? <Compare a={s} b={other} /> : (
        <View>
          <View style={{ flexDirection: 'row', gap: 16 }}>
            <View style={{ flex: 1 }}>
              <Body color={colors.text2}>{s.carName || s.cls}</Body>
              <Body color={colors.text2}>{s.trackName || s.track}</Body>
              <Muted style={{ marginTop: 2 }}>{s.mine ? 'Shared by you' : `By ${s.ownerName}`}, {dayLabel(new Date(s.createdAt)).toLowerCase() === 'today' ? 'today' : dayLabel(new Date(s.createdAt))}</Muted>
            </View>
            <View style={{ alignItems: 'flex-end' }}><Num size={34} color={r.fresh ? colors.cyan : colors.text}>{r.big}</Num><Muted>{r.small}</Muted></View>
          </View>
          {s.tags.length || s.sessionType ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 14 }}>
              {[s.sessionType === 'race' ? 'Race' : s.sessionType === 'quali' ? 'Qualifying' : '', ...s.tags].filter(Boolean).map((t) => (
                <View key={t} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.sm, backgroundColor: colors.raised }}><Medium size={14} color={colors.text2}>{t}</Medium></View>
              ))}
            </View>
          ) : null}
          {s.notes?.trim() ? <Body size={16} selectable style={{ marginTop: 14 }}>{s.notes.trim()}</Body> : null}

          <Head>Laps</Head>
          <Fact label={s.mine ? 'Your best' : 'Their best'} value={s.bestLapMs ? lapTime(s.bestLapMs) : '–'}
            sub={s.bestLapMs ? (s.bestLapOnSetup ? 'Driven on this setup' : 'At this track and class, maybe on another setup') : 'No clean lap on record'} />
          {s.ratersBestOnSetupMs || s.ratersBestMs ? <Fact label="Best by others" value={lapTime(s.ratersBestOnSetupMs ?? s.ratersBestMs)} sub={s.ratersBestOnSetupMs ? 'Driven on this setup' : 'Maybe on another setup'} /> : null}
          <Fact label="Drivers who took it" value={String(s.downloads)} />

          <Head>Your rating</Head>
          <Stars s={s} unlocked={s.downloaded || install.state === 'done'} />

          <Head>Values</Head>
          {file.isLoading ? <Loading label="Loading values" />
            : values === null ? <Empty title="Values did not load" body={errorText(file.error)} action="Try again" onAction={() => void file.refetch()} />
            : values.length ? <Values rows={values} /> : <Muted>This setup has no readable values.</Muted>}
          {same.length ? <Button kind="outline" label="Compare with another setup" onPress={() => setPage('pick')} style={{ marginTop: 20 }} />
            : <Muted style={{ marginTop: 16 }}>No other setup for this car to compare with yet.</Muted>}
          {s.mine ? null : <Pressable accessibilityRole="button" onPress={() => { tap(); setReporting(true); }} style={{ minHeight: 48, justifyContent: 'center', marginTop: 12 }}><Medium color={colors.cyan}>Report this setup</Medium></Pressable>}
          {reporting ? <ReportSheet subject={{ kind: 'setup', title: s.title, owner: s.ownerName, id: s.id }} who={{ name: s.ownerName, setup: s.id }} onClose={() => setReporting(false)} /> : null}
        </View>
      )}
    </Sheet>
  );
}
