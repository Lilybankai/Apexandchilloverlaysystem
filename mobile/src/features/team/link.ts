/** The one line the plan borrows from the pit wall: how much is left in the car being driven. */
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { demoPayload } from './demo';
import type { Wall } from './live';
import { rangeOf, type Payload } from './model';
import type { Bundle, PlanRow } from './planner-calc';

/** "3.4 laps of energy left", when the pit wall has read that driver's car in the last half minute. */
export function useLapsNote(b: Bundle, cur: PlanRow | null): string | null {
  const qc = useQueryClient(), { demo } = useAuth();
  const user = b.drivers.find((d) => d.id === cur?.stint.driver_id)?.user_id;
  if (!user) return null;
  let p: Payload | null = demo && user === 'demo-carl' ? demoPayload(Date.now()) : null;
  for (const [, w] of qc.getQueriesData<Wall>({ queryKey: ['team', 'wall'] })) {
    if (w?.active?.user_id === user && Date.now() - w.at < 30_000) p = w.active.payload;
  }
  const r = rangeOf(p?.fuel);
  return r?.laps == null ? null : `${r.laps.toFixed(1)} laps of ${r.limiting} left`;
}
