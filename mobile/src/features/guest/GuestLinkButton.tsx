/** "Share a live link": the driver's own car, in a browser, for people with no account. */
import { useEffect, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Button, Loading, Medium, Muted, Strong } from '@/components/ui';
import { Bad, Chip, Sheet, Wrap } from '@/features/team/parts';
import { errorText } from '@/lib/data';
import { colors } from '@/theme';
import { copyLink, sendLink, useGuestLinks } from './data';
import { endsLine, isOn, openedLine, type GuestLink, type Hours } from './logic';

const LENGTHS: { hours: Hours; label: string }[] = [{ hours: null, label: 'This race' }, { hours: 4, label: '4 hours' }, { hours: 24, label: '24 hours' }];

export function GuestLinkButton({ style }: { style?: StyleProp<ViewStyle> }) {
  const [open, setOpen] = useState(false);
  const links = useGuestLinks(open);
  const on = links.data?.links.some((l) => isOn(l, Date.now()));
  return (
    <>
      <Button kind="outline" label={on ? 'Your live link is on' : 'Share a live link'} onPress={() => setOpen(true)} style={style} />
      <Sheet title="Share a live link" sub="Family and friends watch your car in any browser. They need no account and no app." open={open} onClose={() => setOpen(false)}>
        {open ? <Links q={links} /> : null}
      </Sheet>
    </>
  );
}

function Links({ q }: { q: ReturnType<typeof useGuestLinks> }) {
  const [hours, setHours] = useState<Hours>(null);
  const [busy, setBusy] = useState('');
  const [bad, setBad] = useState('');
  const [said, setSaid] = useState('');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t); }, []);

  async function run(what: string, f: () => Promise<string>) {
    setBusy(what); setBad(''); setSaid('');
    try { setSaid(await f()); } catch (e) { setBad(errorText(e)); }
    setBusy('');
  }
  const send = async (url: string) => ((await sendLink(url)) === 'copied' ? 'Link copied. Paste it to anyone you like.' : '');

  if (q.isPending) return <Loading label="Looking for your links" />;
  if (!q.data) return <View style={{ gap: 12 }}><Bad text={errorText(q.error)} /><Button kind="outline" label="Try again" onPress={() => void q.refetch()} /></View>;
  const list = q.data.links.filter((l) => Date.parse(l.expires_at) > now);
  const full = list.filter((l) => isOn(l, now)).length >= 3;

  return (
    <View style={{ gap: 20 }}>
      {list.map((l) => (
        <LinkCard key={l.id} link={l} url={q.data.urls[l.id]} now={now} busy={busy}
          onSend={(url) => run(`send${l.id}`, () => send(url))}
          onCopy={(url) => run(`copy${l.id}`, async () => { await copyLink(url); return 'Link copied.'; })}
          onOff={() => run(`off${l.id}`, async () => { await q.switchOff(l.id); return 'Switched off. Anyone still watching is told the link has ended.'; })} />
      ))}

      {full ? <Muted>Three links can be on at once. Switch one off to make another.</Muted> : (
        <View style={{ gap: 12 }}>
          <Strong>{list.length ? 'Make another' : 'How long should it work?'}</Strong>
          <Wrap>{LENGTHS.map((x) => <Chip key={x.label} label={x.label} on={hours === x.hours} onPress={() => setHours(x.hours)} />)}</Wrap>
          <Muted>{hours === null ? 'Ends when this race does. If you are not racing yet, it covers practice and qualifying too, for 24 hours at most.' : `Shows everything you drive for the next ${hours} hours.`}</Muted>
          <Button kind={list.length ? 'outline' : 'primary'} label="Make a link and share it" busy={busy === 'make'} disabled={!!busy && busy !== 'make'} onPress={() => void run('make', async () => send(await q.make(hours)))} />
        </View>
      )}
      <View accessibilityLiveRegion="polite">
        {said ? <Muted color={colors.green}>{said}</Muted> : null}
        <Bad text={bad} />
      </View>

      <View style={{ gap: 14, borderTopWidth: 1, borderColor: colors.line, paddingTop: 16 }}>
        <View>
          <Medium>They can see</Medium>
          <Muted style={{ marginTop: 2 }}>Your Apex name, class and car number. Where you are on the track, your place, the gaps, your lap times, your pit stops, the time left and the weather. Other cars are dots with no names.</Muted>
        </View>
        <View>
          <Medium>They cannot see</Medium>
          <Muted style={{ marginTop: 2 }}>Fuel, energy, tyres, damage, your setup or your plan. The server, your team, your email, or anybody else's name.</Muted>
        </View>
        <View>
          <Medium>When a teammate drives</Medium>
          <Muted style={{ marginTop: 2 }}>The page shows nothing of their stint. It says you have handed over, or that there is no signal, and carries on when you are back in the car.</Muted>
        </View>
        <Muted>Anyone who has the link can open it or pass it on. You can switch it off here at any time.</Muted>
      </View>
    </View>
  );
}

function LinkCard({ link, url, now, busy, onSend, onCopy, onOff }: {
  link: GuestLink; url: string | undefined; now: number; busy: string; onSend: (url: string) => void; onCopy: (url: string) => void; onOff: () => void;
}) {
  const on = isOn(link, now);
  return (
    <View style={{ gap: 12, borderBottomWidth: 1, borderColor: colors.line, paddingBottom: 18 }}>
      <View>
        <Strong color={on ? colors.green : colors.text}>{on ? 'Your link is on' : 'Your race has finished'}</Strong>
        <Muted style={{ marginTop: 2 }}>{endsLine(link, now)}</Muted>
        <Muted>{openedLine(link, now)}</Muted>
        {url ? null : <Muted style={{ marginTop: 6 }}>It was made on another phone, so it cannot be sent again from this one.</Muted>}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {url && on ? <Button label="Share" busy={busy === `send${link.id}`} disabled={!!busy} onPress={() => onSend(url)} style={{ flexGrow: 1 }} /> : null}
        {url && on ? <Button kind="outline" label="Copy" disabled={!!busy} onPress={() => onCopy(url)} style={{ flexGrow: 1 }} /> : null}
        <Button kind="danger" label="Switch off" busy={busy === `off${link.id}`} disabled={!!busy} onPress={onOff} style={{ flexGrow: 1 }} />
      </View>
    </View>
  );
}
