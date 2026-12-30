/**
 * Android 16's live pill: the car's position beside the clock, and the same
 * race on the lock screen. The system draws it, so it cannot use the card in
 * layout-android.tsx; older phones keep that one. Native half: modules/live-pill.
 */
import { requireOptionalNativeModule } from 'expo';
import { createURL } from 'expo-linking';
import { pillOf, type Card } from './card';

type Native = { supported(): boolean; showing(): boolean; post(p: object): void; cancel(): void };
const native = requireOptionalNativeModule<Native>('ApexLivePill');
const MIN = 60_000;

export const pill = native?.supported() ? {
  showing: () => native.showing(),
  post: (c: Card, channelId: string, live: boolean) =>
    native.post({ ...pillOf(c), channelId, live, url: createURL('/team'), color: '#26bbf4', timeoutMs: (live ? 20 : 30) * MIN }),
  cancel: () => native.cancel(),
} : null;
