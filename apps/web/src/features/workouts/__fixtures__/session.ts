// Test fixtures for the session tree — one shape, so the address, the estimate,
// the duration rule and the two screens all test against the same rows.
//
// These are test-only: nothing in the app imports this file, and no test asserts
// a number that comes from anywhere but a fixture it built itself.
//
// The values are the plan's own worked example (§5.2): Upper A, a Z Press slot of
// three sets at 8 reps, one logged band set carrying a complete interval, and a
// Floor Press slot whose set was never logged.

import type {
  EquipmentView,
  ForceBasis,
  WorkoutExerciseView,
  WorkoutSessionTreeView,
  WorkoutSetForceView,
  WorkoutSetView,
} from '@healthforge/shared/schemas';

/** A White band as the library stores one: C = 35 lbf at 3× rest over a 38 in band. */
export const WHITE_BAND: EquipmentView = {
  id: 1,
  label: 'White',
  kind: 'band',
  bandSpec: null,
  lengthIn: 38,
  widthIn: null,
  thicknessIn: null,
  ratedLbfMin: 15,
  ratedLbfMax: 35,
  stiffnessLbf: 35 / (3 - 1 / 9),
  lambdaHi: 3,
  lambdaLo: 1.765,
  lambdaLoBasis: 'ratio_half_force',
  forceModel: 'neo_hookean_v1',
  workingLoadLbf: null,
  routing: null,
  handling: null,
  notes: null,
  createdAt: 0,
  updatedAt: 0,
};

/** The same row with nothing to calibrate against — a hand-typed band. */
export const UNSPECCED_BAND: EquipmentView = {
  ...WHITE_BAND,
  id: 2,
  label: 'Green (typed)',
  stiffnessLbf: null,
  lambdaHi: null,
  lambdaLo: null,
};

/** A plate, so a screen that offers a platform or a mass branch has one. */
export const PLATE: EquipmentView = {
  ...WHITE_BAND,
  id: 3,
  label: '45 lb plate',
  kind: 'free_weight',
  bandSpec: null,
  ratedLbfMin: null,
  ratedLbfMax: null,
  stiffnessLbf: null,
  lambdaHi: null,
  lambdaLo: null,
  lambdaLoBasis: null,
  forceModel: null,
};

/** A second modelled band, so a stack can be two deep. */
export const YELLOW_BAND: EquipmentView = {
  ...WHITE_BAND,
  id: 4,
  label: 'Yellow',
  ratedLbfMin: 20,
  ratedLbfMax: 50,
  stiffnessLbf: 50 / (3 - 1 / 9),
};

export const EQUIPMENT_FIXTURE: EquipmentView[] = [WHITE_BAND, YELLOW_BAND, UNSPECCED_BAND, PLATE];

/** The stored interval of a White single at 11.8 in: 21–35 lbf, 208 J (Appendix C). */
export const COMPLETE_FORCE: WorkoutSetForceView = {
  loN: 21 * 4.448_221_615_260_5,
  hiN: 35 * 4.448_221_615_260_5,
  workJ: 208,
  lambdaLo: 1.76,
  lambdaHi: 3,
  method: 'neo_hookean_v1',
  computedAt: 1_700_000_000_000,
};

export function setView(overrides: Partial<WorkoutSetView> = {}): WorkoutSetView {
  return {
    position: 0,
    state: 'logged',
    reps: 8,
    kg: null,
    rir: 2,
    rpe: null,
    romMm: 300,
    cadence: null,
    setup: { doubled: false, orientation: 'longways', spacers: 0, platformId: null, ropeLoops: 0 },
    attachments: [],
    bands: [{ equipmentId: 1, label: 'White', position: 0 }],
    bandSummary: 'White single',
    attachmentSummary: null,
    force: null,
    forceBasis: null,
    setupVariance: false,
    legacyBandSetup: null,
    ...overrides,
  };
}

export function exerciseView(overrides: Partial<WorkoutExerciseView> = {}): WorkoutExerciseView {
  const sets = overrides.sets ?? [setView()];
  return {
    position: 0,
    exerciseId: 7,
    name: 'Z Press',
    targetSets: 3,
    targetReps: '8',
    targetLoad: null,
    targetRpe: null,
    notes: null,
    sets,
    setsLogged: sets.filter((row) => row.state === 'logged').length,
    setsTotal: sets.length,
    ...overrides,
  };
}

export function sessionTree(
  overrides: Partial<WorkoutSessionTreeView> = {},
): WorkoutSessionTreeView {
  const exercises = overrides.exercises ?? [exerciseView()];
  const sets = exercises.flatMap((exercise) => exercise.sets);
  return {
    ref: 'ref-upper-a',
    date: '2026-12-14',
    title: 'Upper A',
    status: 'active',
    version: 3,
    planId: null,
    weekIndex: null,
    sessionIndex: null,
    startedAt: 1_700_000_000_000,
    endedAt: null,
    durationMin: null,
    elapsedMin: 22,
    feltRpe: null,
    notes: null,
    legacy: false,
    exercises,
    setsLogged: sets.filter((row) => row.state === 'logged').length,
    setsTotal: sets.length,
    next: null,
    workJ: null,
    tonnageKg: null,
    ...overrides,
  };
}

/** A stored basis, for the three-state estimate tests. */
export function basis(
  basis: ForceBasis,
  force: WorkoutSetForceView | null = null,
): {
  force: WorkoutSetForceView | null;
  forceBasis: ForceBasis;
} {
  return { force: basis === 'complete' ? (force ?? COMPLETE_FORCE) : null, forceBasis: basis };
}
