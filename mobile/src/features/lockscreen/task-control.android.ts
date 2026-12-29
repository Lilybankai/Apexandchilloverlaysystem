import * as Notifications from 'expo-notifications';
import { isTaskRegisteredAsync } from 'expo-task-manager';

export const TASK = 'apex-live-race';
/** Registered only while a card is up, so other alerts do not start the app for nothing. */
export async function wakeOnPush(on: boolean): Promise<void> {
  try {
    if ((await isTaskRegisteredAsync(TASK)) === on) return;
    await (on ? Notifications.registerTaskAsync(TASK) : Notifications.unregisterTaskAsync(TASK));
  } catch (e) { console.warn('[lockscreen] background task', e); }
}
