/** Types only. The subset of the desktop's src/telemetry/coachContract.ts that the comparison maths uses. */
/* -------------------------------------------------------------------------- */
/*  Corners                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The parts of a corner, in road order. `exitRun` is full throttle out of
 * the corner up to the next corner's braking point: a slow exit costs most of
 * its time on the straight after it, and without this phase about a third of
 * a lap's loss belonged to no corner.
 */
export type CoachPhase = 'braking' | 'turnIn' | 'midCorner' | 'exit' | 'exitRun';

export const COACH_PHASES: readonly CoachPhase[] = ['braking', 'turnIn', 'midCorner', 'exit', 'exitRun'];

/** One corner of a layout as the catalogue keeps it. */
export interface CatalogCorner {
  /** 'C1'..'Cn', in lap order. Stable for the layout: never renumbered by one lap. */
  id: string;
  entryD: number;
  apexD: number;
  exitD: number;
  /** Which way it turns; null when only found by speed. */
  dir: 'L' | 'R' | null;
  /** Id of the sequence (linked corners: chicanes, esses) this corner belongs to, if any. */
  seq: string | null;
}

export interface CornerCatalog {
  /** The track map key (layout + length), as `data/trackmaps`. */
  mapKey: string;
  trackLengthM: number;
  /** How many laps voted. */
  builtFrom: number;
  corners: CatalogCorner[];
  /** Linked corners, in lap order. */
  sequences: { id: string; cornerIds: string[]; kind: 'chicane' | 'complex' }[];
}

/** Where things happened through one corner on one lap. Lap fractions; null = not found. */
export interface PhasePoints {
  brakeOnD: number | null;
  brakeOffD: number | null;
  turnInD: number | null;
  apexD: number | null;
  pickupD: number | null;
  fullThrottleD: number | null;
  entryKph: number | null;
  minKph: number | null;
  exitKph: number | null;
  /** Speed where the exit run meets the next braking point (the end of the straight). */
  topKph: number | null;
}

/** One corner of a studied lap against a reference lap. */
export interface CornerPhaseLoss {
  /** The catalogue id when the layout has one, else C(index+1) off the reference. */
  id: string;
  index: number;
  /** Boundaries on the REFERENCE lap (they are what makes the split additive). */
  entryD: number;
  apexD: number;
  exitD: number;
  /** End of the exit run: the next corner's brake onset (or entry). */
  runEndD: number;
  /** Studied − reference, entry → runEnd. Positive = losing. Equals the sum of `phases`. */
  lossSec: number;
  phases: Record<CoachPhase, number>;
  mine: PhasePoints;
  ref: PhasePoints;
  /**
   * Loss on the exit run that is NOT the driver's: the gap grew along the
   * straight at equal throttle with no worse exit — a tow ('tow') or a car /
   * setup with more straight-line speed ('car'). Coaching leaves it out.
   */
  straightFlag: null | 'tow' | 'car';
  straightSec: number;
}

export interface CornerSequence {
  cornerIds: string[];
  /** Studied − reference over the whole sequence. */
  lossSec: number;
  /**
   * 'trade': gave time in one corner to win it back in the next (coach the
   *   total, not the halves); 'carry': a loss early in the sequence carried
   *   through it; 'linked': neither, but they are one piece of road.
   */
  kind: 'trade' | 'carry' | 'linked';
}

/** A whole lap against its reference, per corner and per phase. */
export interface LapLossBreakdown {
  lapId: string;
  refLapId: string;
  corners: CornerPhaseLoss[];
  sequences: CornerSequence[];
  /** Before the first corner's entry (start of the lap). */
  leadInSec: number;
  /** Sum of every segment (leadIn + every corner's lossSec). */
  totalSec: number;
  /** Official lap delta minus `totalSec`: trace clock vs timing, shown, never hidden. */
  residualSec: number;
}

