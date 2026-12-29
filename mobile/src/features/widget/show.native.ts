import { requireOptionalNativeModule } from 'expo';
import type { WidgetEntry } from './widget';

type Native = { show: (e: WidgetEntry[]) => void };
let native: Native | null | undefined;
/** Expo Go has no widgets, and importing the package there throws: look before loading it. */
export function show(entries: WidgetEntry[]) {
  try {
    if (native === undefined) native = requireOptionalNativeModule('ExpoWidgets') ? (require('./ApexNext') as Native) : null;
    native?.show(entries);
  } catch (e) { if (__DEV__) console.warn('Widget not updated', e); }
}
