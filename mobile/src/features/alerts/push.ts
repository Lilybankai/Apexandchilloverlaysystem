/**
 * This phone's side of push: permission, channels, and the token on the account.
 * Nothing here asks for permission except enablePush(), which only a button calls.
 */
import Constants from 'expo-constants';
import { isRunningInExpoGo } from 'expo';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { prepare } from '@/features/answers/background';
import { onBeforeSignOut } from '@/lib/auth';
import { unwrap } from '@/lib/companion';
import { ApiError, isDemo, rpc } from '@/lib/data';
import { readPref, writePref } from '@/lib/store';

export type PushState =
  | 'checking'
  | 'unsupported'   // web, a simulator, or Expo Go on Android
  | 'ask'           // never asked, or may be asked again
  | 'blocked'       // refused: only the phone's settings can change it
  | 'no_project'    // this build has no Expo project id, so there is no address to send to
  | 'not_deployed'  // the server side is not switched on
  | 'failed'        // allowed, but the phone could not be registered (offline, most often)
  | 'on';

let state: PushState = 'checking';
const subs = new Set<() => void>();
const set = (s: PushState) => { if (s !== state) { state = s; subs.forEach((f) => f()); } };
export const usePushState = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);

const native = Platform.OS !== 'web';
const canReceive = native && Device.isDevice && !(Platform.OS === 'android' && isRunningInExpoGo());
const projectId = (): string | undefined => Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;

/** Android sorts alerts into channels; one has to exist before Android 13 will even ask. */
export async function ensureChannels() {
  if (Platform.OS !== 'android') return;
  const { HIGH, DEFAULT } = Notifications.AndroidImportance;
  await Notifications.setNotificationChannelAsync('race', { name: 'Race', description: 'Pit calls, messages, your stint, the pit window, fuel, damage and rain', importance: HIGH, vibrationPattern: [0, 250, 150, 250], lightColor: '#26bbf4' });
  // The id the server sends on. Android silently drops an alert for a channel that does not exist.
  await Notifications.setNotificationChannelAsync('default', { name: 'General', description: 'Results, beaten laps and setups', importance: DEFAULT });
}

const allowed = (p: Notifications.NotificationPermissionsStatus) => p.granted || p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
let busy: Promise<void> | null = null;
let deviceToken = '';

async function run(ask: boolean) {
  if (isDemo() || !native) return set('unsupported');
  await ensureChannels();
  let perm = await Notifications.getPermissionsAsync();
  if (ask && !allowed(perm) && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
  if (!allowed(perm)) return set(perm.canAskAgain ? 'ask' : 'blocked');
  if (!canReceive) return set('unsupported');
  const id = projectId();
  if (!id) return set('no_project');
  const device = await Notifications.getDevicePushTokenAsync();
  deviceToken = String(device.data);
  const token = (await Notifications.getExpoPushTokenAsync({ projectId: id, devicePushToken: device })).data;
  // The server only sends this phone alerts with buttons once it says it can draw them.
  const version = `${Constants.expoConfig?.version ?? ''}${(await prepare()) ? '+answers' : ''}`;
  unwrap(await rpc<{ ok: true } | { ok: false; reason: string }>('companion_device_register', { p_token: token, p_platform: Platform.OS, p_app_version: version }));
  await writePref('pushToken', token);
  set('on');
}
function start(ask: boolean): Promise<void> {
  // One at a time: fetching the token fires the token listener, which would call straight back in here.
  busy ??= run(ask).catch((e) => set(e instanceof ApiError && e.kind === 'not_deployed' ? 'not_deployed' : 'failed')).finally(() => { busy = null; });
  return busy;
}
/** Bring the account's record of this phone up to date. Never shows a prompt. */
export const syncPush = () => start(false);
/** From a button: may show the phone's permission prompt. */
export async function enablePush() { await busy; await start(true); }

/** The phone's push service can change the address while the app runs. */
export function onTokenChange() {
  if (!canReceive) return () => {};
  const sub = Notifications.addPushTokenListener((t) => { if (!busy && String(t.data) !== deviceToken) void syncPush(); });
  return () => sub.remove();
}

// For the life of the app, not of a screen: a locked account can sign out too.
onBeforeSignOut(async () => {
  if (!native) return;
  await busy;
  const token = await readPref<string | null>('pushToken', null);
  if (!token) return;
  await writePref('pushToken', null);
  set('checking');
  const removed = rpc<{ ok: boolean }>('companion_device_remove', { p_token: token }).then((r) => r.ok, () => false);
  const slow = new Promise<boolean>((r) => { setTimeout(() => r(false), 4000); });
  // With no signal the server still has the address, so make the address itself stop working.
  if (!(await Promise.race([removed, slow]))) await Notifications.unregisterForNotificationsAsync();
});
