/**
 * @file src/telemetry/r3e/r3eMapRadar.ts
 * STUB from the contract commit — replaced by the map/radar builder.
 * Track map + radar from RaceRoom world positions (see docs/r3e-plan.md §B2).
 */
import type { R3eMapRadarInput, R3eMapRadarModule, R3eMapRadarOutput } from './contract';

export class R3eMapRadar implements R3eMapRadarModule {
  update(_input: R3eMapRadarInput): R3eMapRadarOutput { return {}; }
  reset(): void { /* stub */ }
}
