/** A race taken off by hand stays off. Only storage here: it also runs with the app shut. */
import { readPref, writePref } from '@/lib/store';

type Skip = { team: string; until: number };
const SKIP = 'lockscreen.skip', FOR_MS = 6 * 3_600_000;
export const skipFor = (team: string | null) => (team ? writePref<Skip | null>(SKIP, { team, until: Date.now() + FOR_MS }) : Promise.resolve());
export const unskip = () => writePref<Skip | null>(SKIP, null);
export async function skipped(team: string): Promise<boolean> {
  const s = await readPref<Skip | null>(SKIP, null);
  return s?.team === team && Date.now() < s.until;
}
