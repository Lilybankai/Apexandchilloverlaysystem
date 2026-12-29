import { requireOptionalNativeModule } from 'expo';
import { createURL } from 'expo-linking';
import type { LiveActivity } from 'expo-widgets';
import { Platform } from 'react-native';
import { cardLine, iosTooOld, type Card } from './card';
import type { Surface } from './surface';

const old = iosTooOld(Platform.Version);
const built = requireOptionalNativeModule('ExpoWidgets') !== null;
export const problem: string | null = old ? 'The lock screen card needs iOS 16.2 or later.' : built ? null : 'The lock screen card needs the full Apex app. Expo Go cannot show it.';

/** Loaded only where it exists: importing expo-widgets in Expo Go throws. */
const cards = () => (require('./layout-ios') as typeof import('./layout-ios')).raceCard;
const find = (key: string): LiveActivity<Card> | undefined => cards().getInstances().find((a) => a.getId() === key);
/** Matches the server: a card nobody has refreshed for this long says so by itself. */
const staleAt = (c: Card) => (c.live ? new Date(Date.now() + 5 * 60_000) : undefined);

export const surface: Surface | null = problem ? null : {
  async start(card) {
    try { return cards().start(card, createURL('/team'), staleAt(card)).getId(); } catch (e) {
      // Never on the lock screen without a reason the user can act on.
      console.warn('[lockscreen]', cardLine(card), e);
      throw new Error('Your iPhone would not show the card. Check that Live Activities are on for Apex in Settings.');
    }
  },
  async update(key, card) {
    const a = find(key);
    if (!a) return false;
    await a.update(card, staleAt(card));
    return true;
  },
  async end(key, last) {
    await find(key)?.end(last ? { after: new Date(Date.now() + 30 * 60_000) } : 'immediate', last);
  },
  async token(key) { return (await find(key)?.getPushToken()) ?? null; },
  onToken(key, f) {
    const sub = find(key)?.addPushTokenListener((e) => { if (e.activityId === key) f(e.pushToken); });
    return () => sub?.remove();
  },
  async sweep(keep) {
    await Promise.all(cards().getInstances().filter((a) => a.getId() !== keep).map((a) => a.end('immediate')));
  },
};
