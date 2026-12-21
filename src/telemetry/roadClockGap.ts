/**
 * The gap to a car the sim is not timing, in seconds, from where the two cars
 * are on the road.
 *
 * LMU zeroes its leader-gap for every lapped car (most of a multiclass field
 * within minutes), and for the player once they are lapped themselves, so the
 * relative falls back to road distance. That distance used to be converted at
 * the LAP-AVERAGE pace, which is wrong wherever the road between the cars is
 * not driven at the average speed: the same 100 m is about 1 s on a straight
 * and 3 s in a hairpin, so the figure read up to 50% out and swung as the cars
 * went through corners. A tester heard and saw it as "the car behind is never
 * where the gap says".
 *
 * The fix is the conversion {@link LapClock} already does for the traffic
 * calls: the focus car's own last clean lap as time against position. The gap
 * is then "how long I take to drive from where that car is to where I am" (or
 * the reverse for a car ahead), which is what a timing line would measure.
 *
 * Until a clean lap exists the caller keeps its lap-average figure.
 */
import { LapClock } from './trafficCalls';

/** Lap fraction 0..1 for a road distance on a lap of `trackLength` metres. */
function fractionOf(dist: number, trackLength: number): number {
  const f = (dist / trackLength) % 1;
  return f < 0 ? f + 1 : f;
}

/**
 * Signed seconds between the focus car and another car, the short way round
 * (positive = the car is ahead on the road), or `null` when the clock has no
 * clean lap yet or the inputs are unusable.
 */
export function roadClockGap(
  clock: LapClock,
  carDist: number,
  focusDist: number,
  trackLength: number,
): number | null {
  if (!clock.ready() || !(trackLength > 0)) return null;
  if (!Number.isFinite(carDist) || !Number.isFinite(focusDist)) return null;
  const gap = clock.gap(fractionOf(carDist, trackLength), fractionOf(focusDist, trackLength));
  if (gap === null || !Number.isFinite(gap)) return null;
  // The short way round can never be more than a lap of the focus car's time.
  if (Math.abs(gap) > clock.lapSec()) return null;
  return gap;
}

/**
 * The focus car's lap clock, kept for one car on one track in one session:
 * a change of any of those throws the learned lap away, because a lap driven
 * by another car, or on another circuit, times nothing here.
 */
export class FocusLapClock {
  public readonly clock = new LapClock();
  private key = '';

  /**
   * Feed one frame. `dirty` marks a lap that must not be learned from (pit
   * lane, yellow, not green).
   */
  public observe(
    key: string,
    dist: number | undefined,
    trackLength: number,
    lapSec: number | undefined,
    dirty: boolean,
  ): void {
    if (key !== this.key) {
      this.key = key;
      this.clock.reset();
    }
    if (!(trackLength > 0) || typeof dist !== 'number' || !Number.isFinite(dist)) {
      this.clock.observe(undefined, undefined, true);
      return;
    }
    this.clock.observe(fractionOf(dist, trackLength), lapSec, dirty);
  }
}
