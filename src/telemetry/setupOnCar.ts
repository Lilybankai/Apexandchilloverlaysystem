/**
 * @file src/telemetry/setupOnCar.ts
 * @module telemetry/setupOnCar
 *
 * "Which setup is on the car?" — for the Team tab, so every member of an
 * endurance crew can see what the driver in the seat actually loaded.
 *
 * Source: `GET /rest/garage/summary`, the same payload the game's own setup
 * screen renders. Probed live 2026-12-02 (Silverstone, 911 GT3 R):
 *   - `activeSetup`       "Silverstone\\GO V1.4.3 992GT3 LMGT3 SIL R Esport" —
 *                         the loaded file, prefixed with its track folder
 *   - `unsavedChanges`    true once the loaded file has been edited
 *   - `settingSummaries`  GROUP → KEY → { stringValue, lastSavedStringValue,
 *                         value, caption, … }: every setting in the game's own
 *                         display words ("12.3 deg", "136 kPa", "P6"), next to
 *                         what the saved file holds
 *
 * Pure — no IO — so scripts/test-setup-on-car.js drives it with that capture.
 */

import { fingerprintValues } from './setupFingerprint';

/** One setting in the game's own words. */
export interface SetupValue {
  label: string;
  value: string;
}

/** A setting that differs from the saved file it was loaded from. */
export interface SetupChange {
  label: string;
  /** What the saved file holds. */
  from: string;
  /** What is on the car now. */
  to: string;
}

/** What setup the driven car is on. See {@link readSetupOnCar}. */
export interface SetupOnCar {
  /** The loaded file's name, without its track folder. '' when the sim names none. */
  name: string;
  /** The Settings subfolder it was loaded from ("Silverstone"). */
  folder?: string;
  /** The car, as the garage names it ("Porsche 911 GT3 R LMGT3"). */
  car?: string;
  /** The loaded file has been edited and not saved. */
  edited: boolean;
  /** Which settings differ from the saved file (at most {@link MAX_CHANGES}). */
  changes: SetupChange[];
  /** More settings differ than {@link changes} lists. */
  moreChanges?: number;
  /** The headline numbers, so a crew can compare whatever the file is called. */
  key: SetupValue[];
  /**
   * Hash of every setting's step (fuel, energy, mixture and brake bias left
   * out — see setupFingerprint). Equal on two PCs = the same tune, whatever
   * either driver called the file.
   */
  fp: string;
}

export const MAX_CHANGES = 12;

interface RawSetting {
  key?: unknown;
  caption?: unknown;
  stringValue?: unknown;
  lastSavedStringValue?: unknown;
  value?: unknown;
}

interface RawSummary {
  activeSetup?: unknown;
  unsavedChanges?: unknown;
  car?: { fullPathTree?: unknown } | null;
  settingSummaries?: Record<string, Record<string, unknown>> | null;
}

/** The headline rows: label, then the keys it covers (pairs print once when equal). */
const HEADLINES: Array<[string, string[]]> = [
  ['Rear wing', ['VM_REAR_WING']],
  ['Front wing', ['VM_FRONT_WING']],
  ['Anti-roll bar F', ['VM_FRONT_ANTISWAY']],
  ['Anti-roll bar R', ['VM_REAR_ANTISWAY']],
  ['Ride height F', ['WM_RIDEHEIGHT-W_FL', 'WM_RIDEHEIGHT-W_FR']],
  ['Ride height R', ['WM_RIDEHEIGHT-W_RL', 'WM_RIDEHEIGHT-W_RR']],
  ['Springs F', ['WM_SPRING-W_FL', 'WM_SPRING-W_FR']],
  ['Springs R', ['WM_SPRING-W_RL', 'WM_SPRING-W_RR']],
  ['Camber F', ['WM_CAMBER-W_FL', 'WM_CAMBER-W_FR']],
  ['Camber R', ['WM_CAMBER-W_RL', 'WM_CAMBER-W_RR']],
  ['Toe F', ['VM_FRONT_TOEIN']],
  ['Toe R', ['VM_REAR_TOEIN']],
  ['Pressures F', ['WM_PRESSURE-W_FL', 'WM_PRESSURE-W_FR']],
  ['Pressures R', ['WM_PRESSURE-W_RL', 'WM_PRESSURE-W_RR']],
  ['Compound', ['WM_COMPOUND-W_FL', 'WM_COMPOUND-W_FR', 'WM_COMPOUND-W_RL', 'WM_COMPOUND-W_RR']],
];

/** A value the car does not have ("N/A") or the sim left blank. */
const absent = (s: string): boolean => s === '' || s.toUpperCase() === 'N/A';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** "WM_PRESSURE-W_FL" → "Pressure FL"; "VM_REAR_TOEIN" → "Rear toein". */
function humanKey(key: string, caption: string): string {
  if (caption) return caption.charAt(0).toUpperCase() + caption.slice(1).toLowerCase();
  const m = /^(?:VM|WM)_(.+?)(?:-W_(FL|FR|RL|RR))?$/.exec(key);
  if (!m || !m[1]) return key;
  const words = m[1].replace(/_/g, ' ').toLowerCase();
  const pretty = words.charAt(0).toUpperCase() + words.slice(1);
  return m[2] ? `${pretty} ${m[2]}` : pretty;
}

/** "Silverstone\\GO V1.4.3 …" → name + folder; "<Factory Defaults>" → "Factory Defaults". */
function splitName(active: string): { name: string; folder?: string } {
  const cut = active.lastIndexOf('\\');
  const folder = cut > 0 ? active.slice(0, cut) : undefined;
  const name = (cut >= 0 ? active.slice(cut + 1) : active).replace(/^<(.*)>$/, '$1').trim();
  return folder ? { name, folder } : { name };
}

/**
 * Read the garage summary into a {@link SetupOnCar}, or null for a payload that
 * carries no settings at all (out of a session, or a shape the sim changed).
 */
export function readSetupOnCar(summary: unknown): SetupOnCar | null {
  if (!summary || typeof summary !== 'object') return null;
  const s = summary as RawSummary;
  const groups = s.settingSummaries;
  if (!groups || typeof groups !== 'object') return null;

  const byKey = new Map<string, RawSetting>();
  for (const group of Object.values(groups)) {
    if (!group || typeof group !== 'object') continue;
    for (const [key, row] of Object.entries(group)) {
      if (row && typeof row === 'object') byKey.set(key, row as RawSetting);
    }
  }
  if (byKey.size === 0) return null;

  const values: Record<string, number> = {};
  const changes: SetupChange[] = [];
  let changed = 0;
  for (const [key, row] of byKey) {
    if (typeof row.value === 'number' && Number.isFinite(row.value)) values[key] = row.value;
    const now = str(row.stringValue);
    const saved = str(row.lastSavedStringValue);
    if (now !== saved && !(absent(now) && absent(saved))) {
      changed += 1;
      if (changes.length < MAX_CHANGES) {
        changes.push({ label: humanKey(key, str(row.caption)), from: saved || '—', to: now || '—' });
      }
    }
  }

  const key: SetupValue[] = [];
  for (const [label, keys] of HEADLINES) {
    const vals = keys.map((k) => str(byKey.get(k)?.stringValue)).filter((v) => !absent(v));
    if (vals.length === 0) continue;
    const distinct = Array.from(new Set(vals));
    key.push({ label, value: distinct.join(' / ') });
  }

  const tree = str(s.car?.fullPathTree);
  const car = tree.includes(',') ? tree.split(',').pop()!.trim() : tree;

  return {
    ...splitName(str(s.activeSetup)),
    ...(car ? { car } : {}),
    edited: s.unsavedChanges === true || changed > 0,
    changes,
    ...(changed > changes.length ? { moreChanges: changed - changes.length } : {}),
    key,
    fp: fingerprintValues(values),
  };
}
