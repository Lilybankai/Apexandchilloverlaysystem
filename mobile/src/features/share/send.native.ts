/** Phone: capture the card on screen at its exact size and open the system share sheet. */
import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import type { RefObject } from 'react';
import { PixelRatio, Platform } from 'react-native';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import type { Scene } from './scene';
import type { Sent, Shot } from './send';

export async function send(scene: Scene, name: string, card: RefObject<Shot | null>): Promise<Sent> {
  if (!(await isAvailableAsync())) throw new Error('This phone cannot share pictures.');
  // Android counts the size in pixels, iOS in points that it multiplies by the screen's density.
  const k = Platform.OS === 'ios' ? PixelRatio.get() : 1;
  const shot = await captureRef(card.current as never, { format: 'png', result: 'tmpfile', width: scene.w / k, height: scene.h / k });
  // The file's name is what Discord and Files show, and one name per card keeps the cache small.
  const from = new File(shot.startsWith('file:') ? shot : `file://${shot}`), to = new File(Paths.cache, `${name}.png`);
  if (to.exists) to.delete();
  await from.copy(to);
  releaseCapture(shot);
  await shareAsync(to.uri, { mimeType: 'image/png', dialogTitle: 'Share' });
  return 'shared';
}
