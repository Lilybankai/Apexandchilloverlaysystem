/** Race reminders: notifications this phone schedules for itself. The list is the truth; the phone's queue is made to match it. */
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { onBeforeSignOut, useAuth } from '@/lib/auth';
import { isDemo } from '@/lib/data';
import { hhmm } from '@/lib/format';
import { readPref, usePref, writePref } from '@/lib/store';
import { useRaceAlerts } from './data';
import { canAdd, MAX_REMINDERS, plan, prune, remindAt, type Reminder } from './remindersCore';

const CHANNEL = 'races';
export const localKey = (k: string) => `compete.${isDemo() ? 'demo.' : ''}${k}`;
const real = () => Platform.OS !== 'web' && !isDemo();

/** One change at a time: two quick taps must not each write back a list without the other's bell. */
let line: Promise<unknown> = Promise.resolve();
const inTurn = <T,>(f: () => Promise<T>): Promise<T> => { const p = line.then(f, f); line = p.catch(() => {}); return p; };

async function schedule(r: Reminder): Promise<string | null> {
  const w = remindAt(r.startsAt, Date.now());
  if (!w || !real()) return null;
  return Notifications.scheduleNotificationAsync({
    content: { title: `${r.title} in ${w.lead} ${w.lead === 1 ? 'minute' : 'minutes'}`, body: `${r.track}, starts at ${hhmm(new Date(r.startsAt))}.`, sound: true, data: { url: '/compete/schedule', kind: 'race_soon' } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(w.at), channelId: CHANNEL },
  });
}
const cancel = async (r: Reminder) => { if (r.notifId && real()) await Notifications.cancelScheduledNotificationAsync(r.notifId).catch(() => {}); };

async function allowed(): Promise<boolean> {
  if (!real()) return true;
  // Android shows no permission prompt until a channel exists.
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Race reminders', importance: Notifications.AndroidImportance.HIGH });
  const ok = (p: Notifications.NotificationPermissionsStatus) => p.granted || p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
  return ok(await Notifications.getPermissionsAsync()) || ok(await Notifications.requestPermissionsAsync());
}

export type Outcome = { text: string; fix?: 'settings' | 'alerts' };
export function toggleReminder(r: Omit<Reminder, 'notifId'>, alertsOn: boolean): Promise<Outcome> {
  return inTurn(async () => {
    const key = localKey('reminders'), now = Date.now();
    const list = prune(await readPref<Reminder[]>(key, []), now);
    const had = list.find((x) => x.id === r.id);
    if (had) {
      await cancel(had);
      await writePref(key, list.filter((x) => x.id !== r.id));
      return { text: `Reminder off for ${r.title}.` };
    }
    if (!alertsOn) return { text: 'Race alerts are switched off, so no reminder was set.', fix: 'alerts' };
    const can = canAdd(list, r.startsAt, now);
    if (can === 'too_late') return { text: 'That race is about to start.' };
    if (can === 'full') return { text: `You can have ${MAX_REMINDERS} reminders at once. Turn one off first.` };
    if (!(await allowed())) return { text: 'Notifications are off for Apex on this phone.', fix: 'settings' };
    let notifId: string | null;
    try { notifId = await schedule({ ...r, notifId: null }); } catch { return { text: 'Your phone would not set that reminder. Try again.' }; }
    await writePref(key, prune([...list, { ...r, notifId }], now));
    const w = remindAt(r.startsAt, now)!;
    return { text: real() ? `Reminder set: ${w.lead} min before ${r.title}.` : `Saved. The phone app will remind you ${w.lead} min before.` };
  });
}
/** Drops races that have run, and follows the Alerts switch both ways. */
const sync = (alertsOn: boolean) => inTurn(async () => {
  const key = localKey('reminders'), list = await readPref<Reminder[]>(key, []);
  const p = plan(list, alertsOn, Date.now());
  if (p.live.length === list.length && !p.cancel.length && !(real() && p.schedule.length)) return;
  await Promise.all(p.cancel.map(cancel));
  const ids = new Map<string, string | null>(p.cancel.map((r) => [r.id, null]));
  if (real()) for (const r of p.schedule) ids.set(r.id, await schedule(r).catch(() => null));
  await writePref(key, p.live.map((r) => (ids.has(r.id) ? { ...r, notifId: ids.get(r.id)! } : r)));
});
const forget = () => inTurn(async () => {
  const key = localKey('reminders');
  await Promise.all((await readPref<Reminder[]>(key, [])).map(cancel));
  await writePref(key, []);
});

export function useReminders() {
  const { userId } = useAuth();
  const alerts = useRaceAlerts();
  const [list] = usePref<Reminder[]>(localKey('reminders'), []);
  useEffect(() => { if (alerts.known) void sync(alerts.on); }, [alerts.known, alerts.on]);
  // The next person to sign in on this phone has not asked for these.
  useEffect(() => onBeforeSignOut(forget), [userId]);
  return { list, alertsOn: alerts.on };
}
