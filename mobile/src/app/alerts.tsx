import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { BackHeader, Body, Button, Card, Empty, Loading, Muted, Screen, Strong, SwitchRow, tap } from '@/components/ui';
import { useAlertPrefs } from '@/features/alerts/prefs';
import { enablePush, syncPush, usePushState } from '@/features/alerts/push';
import { useAuth } from '@/lib/auth';
import type { AlertKey } from '@/lib/companion';
import { errorText } from '@/lib/data';
import { colors, radius } from '@/theme';

const ROLES = [{ key: 'driver', label: 'Driver' }, { key: 'engineer', label: 'Engineer' }, { key: 'quiet', label: 'Quiet' }] as const;
const ALERTS: { key: AlertKey; title: string; sub: string }[] = [
  { key: 'calls', title: 'Pit calls and messages', sub: 'From your team, with buttons to answer' },
  { key: 'next_up', title: "I'm in next", sub: 'From the stint plan, before the swap' },
  { key: 'plan', title: 'Stint plan', sub: 'When it is sent or your start moves, and when your hours are wanted' },
  { key: 'pit_window', title: 'Pit window opens', sub: 'Under 4 laps of fuel or energy left' },
  { key: 'fuel_off', title: 'Fuel is off target', sub: 'Half a lap or more short of the flag' },
  { key: 'damage_rain', title: 'Damage or rain', sub: 'With the repair time or the minutes' },
  { key: 'result_ready', title: 'Race result is in', sub: 'For a race you took part in' },
  { key: 'lap_beaten', title: 'Someone beats my lap', sub: 'When someone takes your class record at a track' },
  { key: 'new_setup', title: 'New setup for my car', sub: 'At a track you drove in the last two weeks' },
  { key: 'race_soon', title: 'Race starting soon', sub: 'For races you set a reminder on' },
];

/** Whether alerts can reach this phone, and the one thing to do if they cannot. */
function PhoneState({ deployed }: { deployed: boolean }) {
  const { demo } = useAuth();
  const push = usePushState();
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); } finally { setBusy(false); } };
  if (demo) return <Muted style={{ marginTop: 14 }}>This is the demo, so no alerts are sent.</Muted>;
  const v = push === 'ask' ? { t: 'Alerts are off on this phone', s: 'Allow notifications to get the ones you pick below.', b: 'Turn on alerts', f: enablePush }
    : push === 'blocked' ? { t: 'Alerts are off on this phone', s: "Notifications for Apex are turned off in your phone's settings.", b: 'Open settings', f: () => Linking.openSettings() }
    : push === 'failed' && deployed ? { t: 'This phone is not set up yet', s: 'Notifications are allowed, but we could not finish. Check your signal.', b: 'Try again', f: syncPush }
    : push === 'unsupported' ? { t: 'No alerts here', s: 'Alerts need the Apex app on a phone. Your choices are still saved.' }
    : !deployed || push === 'not_deployed' ? { t: 'Alerts are not switched on yet', s: 'Your choices are saved on this phone. Alerts start once Apex switches them on.' }
    : push === 'no_project' ? { t: 'This version cannot get alerts', s: 'Your choices are saved, and will work after an app update.' }
    : null;
  if (!v) return push === 'on' ? <Muted color={colors.green} style={{ marginTop: 14 }}>Alerts are on for this phone.</Muted> : null;
  return (
    <Card style={{ marginTop: 14, gap: 4 }}>
      <Strong size={17}>{v.t}</Strong>
      <Muted>{v.s}</Muted>
      {v.b ? <Button label={v.b} busy={busy} disabled={busy} onPress={() => void run(v.f)} style={{ marginTop: 10 }} /> : null}
    </Card>
  );
}

export default function Alerts() {
  const { data, error, isPending, refetch, saveError, pickRole, flip } = useAlertPrefs();
  return (
    <Screen header={<BackHeader title="Tell me when" sub="Pick how much you want, then fine-tune." backLabel="Home" />} edges={['top', 'bottom']}>
      {data ? (
        <>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {ROLES.map((r) => {
              const on = data.prefs.role === r.key;
              return (
                <Pressable key={r.key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => { tap(); pickRole(r.key); }}
                  style={{ flex: 1, height: 46, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: radius.sm, borderColor: on ? colors.cyan : colors.line, backgroundColor: on ? colors.cyan : colors.panel }}>
                  <Strong size={15} numberOfLines={1} color={on ? colors.onCyan : colors.text}>{r.label}</Strong>
                </Pressable>
              );
            })}
          </View>
          <PhoneState deployed={data.deployed} />
          {saveError ? <Body accessibilityRole="alert" color={colors.amber} style={{ marginTop: 12 }}>{`That was not saved. ${errorText(saveError)}`}</Body> : null}
          {data.unsent && data.deployed ? <Muted accessibilityRole="alert" style={{ marginTop: 12 }}>Saved on this phone. It reaches your account when you have signal.</Muted> : null}
          <View style={{ marginTop: 12 }}>
            {ALERTS.map((a) => <SwitchRow key={a.key} title={a.title} sub={a.sub} value={data.prefs.alerts[a.key]} onChange={(v) => flip(a.key, v)} />)}
          </View>
          <Muted size={14} style={{ marginTop: 14 }}>Pit, fuel, damage and rain alerts come in races, while the driver's PC is sharing with the team. Whoever is driving never gets them.</Muted>
        </>
      ) : isPending ? <Loading label="Loading your alerts" />
        : <Empty title="Could not load your alerts" body={errorText(error)} action="Try again" onAction={() => void refetch()} />}
    </Screen>
  );
}
