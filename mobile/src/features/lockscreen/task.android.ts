/**
 * Turns a silent push into the new card, with the app open or shut. Android
 * starts the app's code without its screens for this, so the entry file has to
 * import it: a route or a layout is never loaded.
 */
import { requireOptionalNativeModule } from 'expo';
import type { NotificationTaskPayload } from 'expo-notifications';
import { defineTask } from 'expo-task-manager';
import { readPush } from './card';
import { takePush } from './follow';
import { TASK } from './task-control.android';

if (requireOptionalNativeModule('ExpoTaskManager')) {
  defineTask<NotificationTaskPayload>(TASK, async ({ data }) => {
    if (!data || 'actionIdentifier' in data) return;
    const push = readPush(data.data?.dataString);
    if (push) await takePush(push).catch((e) => console.warn('[lockscreen] push', e));
  });
}
