/**
 * @file src/telemetry/r3e/ranked.ts
 * STUB from the contract commit — replaced by the ranked builder.
 * Ratings/reputation, projected changes, Leaderboard-Challenge quali board
 * (see docs/r3e-plan.md §B4).
 */
import type { R3eRankedInput, R3eRankedModule, R3eRankedOutput } from './contract';

/** Injectable JSON fetcher (tests pass a fake; live uses the app's net fetch). */
export type R3eFetchJson = (url: string) => Promise<unknown>;

export interface R3eRankedOptions {
  /** Omit to disable all network access (capture replays, demo). */
  fetchJson?: R3eFetchJson;
}

export class R3eRanked implements R3eRankedModule {
  constructor(_opts: R3eRankedOptions = {}) { /* stub */ }
  update(_input: R3eRankedInput): R3eRankedOutput {
    return { ratings: new Map(), ratingDelta: new Map() };
  }
  reset(): void { /* stub */ }
}
