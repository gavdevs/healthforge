import { describe, expect, it } from 'vitest';

import {
  bandIdForLabel,
  LADDER_RUNGS,
  LADDER_SETUP,
  ladderSetupLabel,
  type LadderStep,
  nextLadderStep,
  ownerLadder,
  previousLadderStep,
  rungForForceN,
  stepForStack,
} from './bandLadder';
import { NEWTONS_PER_LBF } from './bands';

const OWNER_KIT = ['orange', 'yellow', 'white', 'light-green', 'heavy-green'] as const;

function ownerSteps() {
  return ownerLadder(OWNER_KIT);
}

function labelOf(steps: readonly LadderStep[], label: string) {
  const step = steps.find((candidate) => candidate.rung.label === label);
  if (step === undefined) throw new Error(`missing rung ${label}`);
  return step;
}

describe('owner ladder', () => {
  it('is the owner kit’s 31 rungs, strictly increasing by published minimum', () => {
    const steps = ownerSteps();
    expect(steps).toHaveLength(31);
    expect(steps[0]?.rung.label).toBe('Orange');
    expect(steps[0]?.rung.lbfSingled).toEqual([5, 10]);
    expect(steps.at(-1)?.rung.label).toBe(
      'Heavy Green + Light Green + White + Yellow + Orange',
    );
    expect(steps.at(-1)?.rung.lbfSingled).toEqual([155, 310]);
    const minima = steps.map((step) => step.rung.lbfSingled[0]);
    expect(minima).toEqual([...minima].sort((a, b) => a - b));
    expect(new Set(minima).size).toBe(minima.length);
    for (const step of steps) {
      expect(step.rung.bands.some((band) => band === 'black' || band === 'blue-kong')).toBe(
        false,
      );
    }
  });

  it('excludes rungs needing an unowned band and narrows honestly', () => {
    const steps = ownerLadder(['white', 'yellow']);
    expect(steps.map((step) => step.rung.label)).toEqual(['Yellow', 'White', 'White + Yellow']);
    expect(ownerLadder([])).toEqual([]);
  });
});

describe('stepping', () => {
  it('walks up to the top and down to the bottom, null at the ends', () => {
    const steps = ownerSteps();
    const whiteYellow = labelOf(steps, 'White + Yellow');
    expect(nextLadderStep(steps, whiteYellow.rung.id)?.rung.label).toBe(
      'White + Yellow + Orange',
    );
    const top = steps.at(-1);
    if (top === undefined) throw new Error('no top rung');
    expect(nextLadderStep(steps, top.rung.id)).toBeNull();
    const bottom = steps[0];
    if (bottom === undefined) throw new Error('no bottom rung');
    expect(previousLadderStep(steps, bottom.rung.id)).toBeNull();
    expect(previousLadderStep(steps, whiteYellow.rung.id)).toBeDefined();
    expect(nextLadderStep(steps, 999)).toBeNull();
  });

  it('resolves a member set, ignores doubling, and refuses a mixed stack', () => {
    const steps = ownerSteps();
    const singled = stepForStack(steps, [
      { bandId: 'white', doubled: false },
      { bandId: 'yellow', doubled: false },
    ]);
    expect(singled?.rung.label).toBe('White + Yellow');
    const doubled = stepForStack(steps, [
      { bandId: 'white', doubled: true },
      { bandId: 'yellow', doubled: true },
    ]);
    expect(doubled?.rung.id).toBe(singled?.rung.id);
    expect(
      stepForStack(steps, [
        { bandId: 'white', doubled: true },
        { bandId: 'yellow', doubled: false },
      ]),
    ).toBeNull();
    expect(stepForStack(steps, [])).toBeNull();
    expect(
      stepForStack(steps, [
        { bandId: 'black', doubled: false },
        { bandId: 'orange', doubled: false },
      ]),
    ).toBeNull();
  });
});

describe('force resolution', () => {
  it('reports inside, below and above against the published range', () => {
    const steps = ownerSteps();
    const inside = rungForForceN(steps, 7 * NEWTONS_PER_LBF, false);
    expect(inside?.step.rung.label).toBe('Orange');
    expect(inside?.position).toBe('inside');
    const doubled = rungForForceN(steps, 15 * NEWTONS_PER_LBF, true);
    expect(doubled?.step.rung.label).toBe('Orange');
    expect(doubled?.position).toBe('inside');
    expect(rungForForceN(steps, 1 * NEWTONS_PER_LBF, false)).toMatchObject({
      position: 'below',
    });
    expect(rungForForceN(steps, 1_000 * NEWTONS_PER_LBF, false)).toMatchObject({
      position: 'above',
    });
    expect(rungForForceN([], 100, false)).toBeNull();
  });
});

describe('label matching', () => {
  it.each([
    ['Orange', 'orange'],
    ['orange band', 'orange'],
    ['Orange 38 in band', 'orange'],
    ['Heavy Green 38 in band', 'heavy-green'],
    ['Light Green 38in band', 'light-green'],
    ['White 38 inch band', 'white'],
    ['Light Green', 'light-green'],
    ['heavygreen', 'heavy-green'],
    ['Blue Kong', 'blue-kong'],
    ['Kong', 'blue-kong'],
    ['blue kong bands', 'blue-kong'],
    ['Resistance band', null],
    ['', null],
  ])('%s → %s', (label, expected) => {
    expect(bandIdForLabel(label)).toBe(expected);
  });

  it('never maps an unknown colour by guesswork', () => {
    expect(bandIdForLabel('Green')).toBeNull();
    expect(bandIdForLabel('Red band')).toBeNull();
  });
});

describe('setup sub-steps', () => {
  it('never adds rungs and never states a force', () => {
    expect(LADDER_RUNGS).toHaveLength(127);
    expect(ownerSteps()).toHaveLength(31);
    const label = ladderSetupLabel({ spacers: 4, ropeIn: 5 });
    expect(label).toContain('2 in shorter');
    expect(label).toContain('5 in rope');
    expect(label).toContain(LADDER_SETUP.spacerEffect);
    expect(label).toContain(LADDER_SETUP.ropeEffect);
    expect(label).not.toMatch(/lbf|kgf|kg\b|newton/i);
    expect(ladderSetupLabel({ spacers: 1, ropeIn: 12.5 })).toContain('1/2 in shorter');
    expect(ladderSetupLabel({ ropeIn: 12.5 })).toContain('12 1/2 in rope');
  });
});
