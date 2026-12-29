/**
 * The phone's own lock screen: a Live Activity on iPhone (surface.ios.ts), an
 * ongoing notification on Android (surface.android.ts). This is the web's: none.
 */
import type { Card } from './card';

export type Surface = {
  /** Puts the card up and returns its key. Throws a sentence the user can read. */
  start(card: Card): Promise<string>;
  /** False when the card is no longer there: the user has swiped it away. */
  update(key: string, card: Card): Promise<boolean>;
  /** With a card: leave that as the last word for a while. Without: gone now. */
  end(key: string, last?: Card): Promise<void>;
  /** Where the server sends updates, when the phone has an address to give. */
  token(key: string): Promise<string | null>;
  onToken(key: string, f: (token: string) => void): () => void;
  /** Takes down cards left behind by an earlier run. */
  sweep(keep: string | null): Promise<void>;
};
export const surface: Surface | null = null as Surface | null;
/** Why there is none, in words. Null on the website, where the button just stays away. */
export const problem: string | null = null as string | null;
