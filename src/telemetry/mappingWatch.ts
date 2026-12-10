/**
 * @file src/telemetry/mappingWatch.ts
 * @module telemetry/mappingWatch
 *
 * Notices when a shared-memory view has gone DEAD, so its reader can drop it
 * and open the live one.
 *
 * ## Why this exists (2026-12-10, 1.3.23-beta.2)
 * The readers open LMU's named mappings once and keep them for the life of the
 * app. Close the game and start it again while Apex keeps running, and the view
 * Apex holds is the previous game's: a fresh `OpenFileMappingW` by the same
 * name finds the new game's live buffer (verified: a second process read rpm
 * 6983 and moving pedals), while the old view sat on speed 0, a flat 2933 rpm
 * and pedals at zero for as long as the app ran. No rev lights, a dead speedo,
 * no inputs, with REST (standings, session) still live so nothing looked
 * disconnected. Stop/Start in the app cured it, which is the reopen this does
 * by itself.
 *
 * ## How
 * Every LMU buffer starts with the writer's version counter
 * (`mVersionUpdateBegin`), bumped on every write: ~50/s for telemetry on
 * track, a few per second for scoring. Fed that counter on each read, the watch
 * says "reopen" once it has not moved for {@link FrozenMappingWatch} `frozenMs`.
 * A paused game or the menus also stop the counter; reopening then is a cheap
 * no-op that finds the same buffer, and it is rate-limited to once per
 * `frozenMs`.
 */

export class FrozenMappingWatch {
  private last = Number.NaN;
  private lastChangeAt = 0;
  private lastReopenAt = -Infinity;

  public constructor(
    private readonly frozenMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Feed the buffer's version counter. True when the view should be reopened. */
  public stale(counter: number): boolean {
    const t = this.now();
    if (counter !== this.last) {
      this.last = counter;
      this.lastChangeAt = t;
      return false;
    }
    if (t - this.lastChangeAt < this.frozenMs) return false;
    if (t - this.lastReopenAt < this.frozenMs) return false;
    this.lastReopenAt = t;
    this.lastChangeAt = t;
    this.last = Number.NaN;
    return true;
  }
}
