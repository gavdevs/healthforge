// The band ladder as a progression primitive: one pure implementation over
// the vendor's typed 127-row chart, shared by the API service, the web view
// and the MCP tool. A rung is a member band SET; doubling scales the
// published range and never changes the rung. Setup sub-steps (spacers,
// ropes) are labelled with the vendor's direction of effect only — they
// never add rows and never produce a force number.

import type { LadderBandId, LadderRung } from '../data/bandLadder';
import { LADDER_RUNGS } from '../data/bandLadder';
import type { LadderSetup } from '../schemas/workouts';
import { NEWTONS_PER_LBF } from './bands';

export { LADDER_BANDS, LADDER_RUNGS } from '../data/bandLadder';
export type { LadderBand, LadderBandId, LadderRung } from '../data/bandLadder';

/** One rung in an owner's ordered ladder. `position` is 1-based. */
export interface LadderStep {
  rung: LadderRung;
  position: number;
}

/** Where a force sits relative to the nearest rung's published range. */
export type LadderPosition = 'inside' | 'below' | 'above';

export interface ForceRung {
  step: LadderStep;
  position: LadderPosition;
}

/** A stack member as the ladder sees it — a colour and its doubling state. */
export interface LadderStackBand {
  bandId: LadderBandId;
  doubled: boolean;
}

/**
 * Recognise a band's published colour from its equipment label: a trailing
 * size ("38 in", "38in", "38 inch") dropped, lowercase, non-letters stripped,
 * a trailing "band"/"bands" dropped, the published aliases applied. Returns
 * null for anything else — an unrecognised label is reported, never guessed at.
 *
 * The size phrase is dropped first because the seeded rows carry it
 * ("Orange 38 in band"); stripping only letters would leave "orangein", which
 * is not a colour.
 */
export function bandIdForLabel(label: string): LadderBandId | null {
  const withoutSize = label.replace(/\d+(?:\.\d+)?\s*(?:in|inch|inches)\b\.?/gi, ' ');
  let key = withoutSize.toLowerCase().replace(/[^a-z]/g, '');
  if (key.endsWith('bands')) key = key.slice(0, -'bands'.length);
  else if (key.endsWith('band')) key = key.slice(0, -'band'.length);
  if (key === 'heavygreen') return 'heavy-green';
  if (key === 'lightgreen') return 'light-green';
  if (key === 'bluekong' || key === 'kong') return 'blue-kong';
  if (key === 'orange') return 'orange';
  if (key === 'yellow') return 'yellow';
  if (key === 'white') return 'white';
  if (key === 'black') return 'black';
  return null;
}

/**
 * The usable ladder: every published rung whose member bands are all owned,
 * ordered by published singled minimum ascending, ties by published row
 * position. An unowned member excludes the whole rung.
 */
export function ownerLadder(ownedBandIds: Iterable<LadderBandId>): LadderStep[] {
  const owned = new Set(ownedBandIds);
  return LADDER_RUNGS.filter((rung) => rung.bands.every((band) => owned.has(band)))
    .sort((a, b) => a.lbfSingled[0] - b.lbfSingled[0] || a.id - b.id)
    .map((rung, index) => ({ rung, position: index + 1 }));
}

/** The successor rung, or null at the top — no wrapping. */
export function nextLadderStep(
  steps: readonly LadderStep[],
  id: number,
): LadderStep | null {
  const index = steps.findIndex((step) => step.rung.id === id);
  if (index < 0) return null;
  return steps[index + 1] ?? null;
}

/** The predecessor rung, or null at the bottom — no wrapping. */
export function previousLadderStep(
  steps: readonly LadderStep[],
  id: number,
): LadderStep | null {
  const index = steps.findIndex((step) => step.rung.id === id);
  if (index <= 0) return null;
  return steps[index - 1] ?? null;
}

/**
 * The rung a stack sits on, by member-set equality. Doubling scales the
 * range only, so all-doubled and all-singled stacks share the rung; a mixed
 * stack, a duplicate band, or no stack has no rung — never a nearest guess.
 */
export function stepForStack(
  steps: readonly LadderStep[],
  stack: readonly LadderStackBand[],
): LadderStep | null {
  if (stack.length === 0) return null;
  const ids = new Set<LadderBandId>();
  let doubled: boolean | null = null;
  for (const member of stack) {
    if (ids.has(member.bandId)) return null;
    ids.add(member.bandId);
    if (doubled === null) doubled = member.doubled;
    else if (doubled !== member.doubled) return null;
  }
  return (
    steps.find((step) => {
      if (step.rung.bands.length !== ids.size) return false;
      return step.rung.bands.every((band) => ids.has(band));
    }) ?? null
  );
}

/**
 * Resolve a computed force to a rung: the highest rung whose published
 * minimum the force reaches. Inside that rung's published range is
 * `inside`; beyond the range or outside the ends is reported honestly
 * against the nearest end rung. Null only when the owner has no rungs.
 */
export function rungForForceN(
  steps: readonly LadderStep[],
  forceN: number,
  doubled: boolean,
): ForceRung | null {
  const first = steps[0];
  if (first === undefined) return null;
  const rangeOf = (step: LadderStep) =>
    doubled ? step.rung.lbfDoubled : step.rung.lbfSingled;
  const lbf = forceN / NEWTONS_PER_LBF;
  if (lbf < rangeOf(first)[0]) return { step: first, position: 'below' };
  let chosen = first;
  for (const step of steps) {
    if (rangeOf(step)[0] <= lbf) chosen = step;
  }
  if (lbf > rangeOf(chosen)[1]) return { step: chosen, position: 'above' };
  return { step: chosen, position: 'inside' };
}

/**
 * The vendor's setup sub-step facts: a spacer shortens one loop by 1/2 in
 * (four per set); ropes come in 5, 6, 12 1/2 and 29 in knot-to-tail. The
 * vendor publishes direction only, so no force delta exists here.
 */
export const LADDER_SETUP = {
  spacerShortensLoopIn: 0.5,
  spacersPerSet: 4,
  ropeLengthsIn: [5, 6, 12.5, 29],
  ropeEffect: 'longer rope = less force',
  spacerEffect: 'a spacer = more force',
} as const;

function inchLabel(inches: number): string {
  const whole = Math.floor(inches);
  const half = Math.round((inches - whole) * 2);
  if (half === 0) return `${whole}`;
  return whole === 0 ? '1/2' : `${whole} 1/2`;
}

/**
 * A human label for a rung's setup inputs — loop shortening and the rope's
 * direction only. It states lengths and counts; it never states a force.
 */
export function ladderSetupLabel(setup: LadderSetup): string {
  const parts: string[] = [];
  const spacers = setup.spacers ?? 0;
  if (spacers > 0) {
    const shorter = spacers * LADDER_SETUP.spacerShortensLoopIn;
    parts.push(
      `${spacers} spacer${spacers === 1 ? '' : 's'} = loop ${inchLabel(shorter)} in shorter (${LADDER_SETUP.spacerEffect})`,
    );
  } else {
    parts.push('no spacers');
  }
  if (setup.ropeIn !== undefined) {
    parts.push(`${inchLabel(setup.ropeIn)} in rope (${LADDER_SETUP.ropeEffect})`);
  }
  return parts.join(' · ');
}
