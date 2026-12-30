import { requireOptionalNativeModule } from 'expo';
import { createURL } from 'expo-linking';
import * as Notifications from 'expo-notifications';
import { enablePush } from '@/features/alerts/push';
import { readPref } from '@/lib/store';
import { cardLine, type Card } from './card';
import { pill } from './pill.android';
import type { Surface } from './surface';

export const problem: string | null = requireOptionalNativeModule('ExpoWidgets') ? null : 'The lock screen card needs the full Apex app. Expo Go cannot show it.';
const KEY = 'race', CHANNEL = 'live-race';
const MIN = 60_000;

/** Loaded only where it exists: importing expo-widgets in Expo Go throws. */
const notices = () => (require('./layout-android') as typeof import('./layout-android')).raceNotice;
const words = (c: Card) => ({ title: `${c.pos} ${c.live ? c.call : ''}`.trim(), text: cardLine(c) });

export const surface: Surface | null = problem ? null : {
  async start(card) {
    // Android shows nothing at all without this permission, and the server needs the phone's address.
    await enablePush();
    if (!(await Notifications.getPermissionsAsync()).granted) throw new Error("Notifications are off for Apex. Turn them on in your phone's settings, then try again.");
    // Its own silent channel, so it can be turned off without losing the race alerts.
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Race on your lock screen', description: 'Position, gaps and the box call while you follow a car', importance: Notifications.AndroidImportance.LOW,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC, showBadge: false,
    });
    if (pill) { pill.post(card, CHANNEL, true); return KEY; }
    await notices().post(card, {
      ...words(card), id: KEY, channelId: CHANNEL, ongoing: true, url: createURL('/team'), color: '#26bbf4',
      // A phone that hears nothing for this long takes the card down rather than show old numbers.
      timeoutAfter: 20 * MIN,
    });
    return KEY;
  },
  async update(_key, card) {
    if (pill) {
      if (!pill.showing()) return false;
      pill.post(card, CHANNEL, true);
      return true;
    }
    const n = await notices().get(KEY);
    if (!n) return false;
    await n.update(card, words(card));
    return true;
  },
  async end(_key, last) {
    if (pill) {
      if (last && pill.showing()) pill.post(last, CHANNEL, false); else pill.cancel();
      return;
    }
    const n = await notices().get(KEY);
    if (last) await n?.update(last, { ...words(last), ongoing: false, timeoutAfter: 30 * MIN });
    else await n?.cancel();
  },
  token: () => readPref<string | null>('pushToken', null),
  onToken: () => () => {},
  // Both: the phone may have been updated to Android 16 with an old card up.
  async sweep(keep) { if (!keep) pill?.cancel(); if (!keep || pill) await notices().cancelAll(); },
};
