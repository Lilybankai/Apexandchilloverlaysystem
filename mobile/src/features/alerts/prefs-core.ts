import type { AlertKey, Prefs, Role } from '../../lib/companion.ts';

const KEYS: AlertKey[] = ['next_up', 'pit_window', 'fuel_off', 'damage_rain', 'result_ready', 'lap_beaten', 'new_setup', 'race_soon'];
const ROLES: Role[] = ['driver', 'engineer', 'quiet', 'custom'];
/** Saved settings from anywhere, made safe to draw: a key we do not know is dropped, a missing one is off. */
export function normalise(raw: unknown): Prefs | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { role?: unknown; alerts?: unknown };
  if (!r.alerts || typeof r.alerts !== 'object') return null;
  const a = r.alerts as Record<string, unknown>;
  return {
    role: ROLES.includes(r.role as Role) ? (r.role as Role) : 'custom',
    alerts: Object.fromEntries(KEYS.map((k) => [k, a[k] === true])) as Record<AlertKey, boolean>,
  };
}
