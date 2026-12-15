// Fixtures for the three read screens' tests (W7).
//
// Not app code: nothing outside `*.test.*` imports this module, so it never
// reaches the bundle. It exists because the reads return wide shapes and a test
// that had to spell out every field inline would bury the one value it is about.
//
// The numbers are the plan's own worked example — a White single at a 12 in
// sweep is `est. 21–35 lbf · 208 J` (§5.3) — so a test that reads it can compare
// against the document instead of against another guess.

import type {
  EquipmentForceView,
  EquipmentView,
  ExerciseDetailView,
  ExerciseHistoryView,
  WorkoutEffortRowView,
  WorkoutEffortView,
  WorkoutExerciseView,
  WorkoutHistoryView,
  WorkoutLastPerformanceView,
  WorkoutRecentPerformancesView,
  WorkoutSessionTreeView,
  WorkoutSetView,
} from '@healthforge/shared/schemas';

/** 21 lbf at the bottom of the rep, 35 lbf at the top, 208 J of modelled work. */
export const WHITE_SINGLE_FORCE = {
  loN: 93.4,
  hiN: 155.7,
  workJ: 208.4,
  lambdaLo: 1.6,
  lambdaHi: 3,
  method: 'neo_hookean_v1',
  computedAt: 1_795_000_000_000,
} as const;

/** A logged band set: 8 reps, one White band single, 2 in reserve, estimated. */
export function bandSet(overrides: Partial<WorkoutSetView> = {}): WorkoutSetView {
  return {
    position: 0,
    state: 'logged',
    reps: 8,
    kg: null,
    rir: 2,
    rpe: null,
    romMm: 304.8,
    cadence: null,
    setup: {
      doubled: false,
      orientation: 'longways',
      spacers: 2,
      platformId: null,
      ropeLoops: null,
    },
    attachments: [],
    bands: [
      { equipmentId: 1, label: 'White', position: 0 },
      { equipmentId: 2, label: 'White', position: 1 },
    ],
    bandSummary: 'White single',
    attachmentSummary: 'bar',
    force: WHITE_SINGLE_FORCE,
    forceBasis: 'complete',
    setupVariance: false,
    legacyBandSetup: null,
    ...overrides,
  };
}

/** A band set whose sweep was never recorded: no interval, and it says why. */
export function romMissingSet(overrides: Partial<WorkoutSetView> = {}): WorkoutSetView {
  return bandSet({
    position: 1,
    romMm: null,
    force: null,
    forceBasis: 'rom_missing',
    ...overrides,
  });
}

/** A logged mass set: 45 lb, stored as kg. */
export function massSet(overrides: Partial<WorkoutSetView> = {}): WorkoutSetView {
  return {
    position: 0,
    state: 'logged',
    reps: 5,
    kg: 20.411_656_65,
    rir: 1,
    rpe: null,
    romMm: null,
    cadence: null,
    setup: { doubled: false, orientation: null, spacers: null, platformId: null, ropeLoops: null },
    attachments: [],
    bands: [],
    bandSummary: null,
    attachmentSummary: null,
    force: null,
    forceBasis: null,
    setupVariance: false,
    legacyBandSetup: null,
    ...overrides,
  };
}

/** A set that was never recorded — present, and empty (§8.3 invariant 2). */
export function pendingSet(overrides: Partial<WorkoutSetView> = {}): WorkoutSetView {
  return bandSet({
    position: 2,
    state: 'pending',
    reps: null,
    rir: null,
    force: null,
    forceBasis: null,
    ...overrides,
  });
}

/** One exercise slot with its sets. */
export function slot(overrides: Partial<WorkoutExerciseView> = {}): WorkoutExerciseView {
  const sets = overrides.sets ?? [bandSet()];
  return {
    position: 0,
    exerciseId: 12,
    name: 'Z Press',
    targetSets: 3,
    targetReps: '8',
    targetLoad: 'White single',
    targetRpe: null,
    notes: null,
    sets,
    setsLogged: sets.filter((set) => set.state === 'logged').length,
    setsTotal: sets.length,
    ...overrides,
  };
}

/** One session, as `workoutSessions.history` hands it over. */
export function sessionTree(
  overrides: Partial<WorkoutSessionTreeView> = {},
): WorkoutSessionTreeView {
  const exercises = overrides.exercises ?? [slot()];
  const sets = exercises.flatMap((exercise) => exercise.sets);
  return {
    ref: 'ref-upper-a',
    date: '2026-12-02',
    title: 'Upper A',
    status: 'complete',
    version: 3,
    planId: 2,
    weekIndex: 1,
    sessionIndex: 0,
    startedAt: 1_794_000_000_000,
    endedAt: 1_794_002_520_000,
    durationMin: 42,
    elapsedMin: null,
    feltRpe: 7,
    notes: null,
    legacy: false,
    exercises,
    setsLogged: sets.filter((set) => set.state === 'logged').length,
    setsTotal: sets.length,
    next: null,
    workJ: 208.4,
    tonnageKg: null,
    ...overrides,
  };
}

/** A history read of one finished session. */
export function historyView(rows: WorkoutSessionTreeView[] = [sessionTree()]): WorkoutHistoryView {
  return { filter: 'all', rows, total: rows.length };
}

/** One recalled performance: the newest logged set of a movement. */
export function performance(
  overrides: Partial<WorkoutLastPerformanceView> = {},
): WorkoutLastPerformanceView {
  return {
    date: '2026-12-02',
    sessionRef: 'ref-upper-a',
    title: 'Upper A',
    exercisePosition: 0,
    setPosition: 2,
    reps: 8,
    rir: 2,
    rpe: null,
    kg: null,
    bandSummary: 'White single',
    romMm: 304,
    force: WHITE_SINGLE_FORCE,
    forceBasis: 'complete',
    ...overrides,
  };
}

/** The Last-5 read. */
export function recentPerformances(
  performances: WorkoutLastPerformanceView[] = [performance()],
): WorkoutRecentPerformancesView {
  return { exercise: { exerciseId: 12, name: 'Z Press' }, performances };
}

/** The movement's trend, split by kind — a mass point and two band points. */
export function exerciseHistoryView(
  overrides: Partial<ExerciseHistoryView> = {},
): ExerciseHistoryView {
  const mass = [
    { date: '2026-11-20', kind: 'mass' as const, value: 22.679_618_1, unit: 'kg' as const },
  ];
  const band = [
    { date: '2026-11-20', kind: 'band' as const, value: 180.2, unit: 'J' as const },
    { date: '2026-12-02', kind: 'band' as const, value: 208.4, unit: 'J' as const },
  ];
  return {
    exercise: { exerciseId: 12, name: 'Z Press' },
    points: [...mass, ...band],
    series: { mass, band },
    ...overrides,
  };
}

/** A library row with an authored guide, including the plate safety line. */
export function exerciseDetail(overrides: Partial<ExerciseDetailView> = {}): ExerciseDetailView {
  return {
    id: 12,
    name: 'Z Press',
    setup: 'singled',
    muscleGroups: ['shoulders'],
    families: ['shoulders'],
    equipment: ['band', 'platform'],
    guide: {
      instructionsMd:
        '1. Loop the band under the plate and stand on it\n2. Sit tall and press overhead\n3. Never step off the plate while bands are under tension',
      cuesMd: '- Ribs down\n- Knees soft',
      demoUrl: 'https://example.test/z-press.mp4',
      demoSource: 'harambe_site',
      demoMedia: 'linked',
      source: 'harambe',
      sourceUrl: null,
      gaps: [],
    },
    lastPerformance: null,
    ...overrides,
  };
}

/** An owned band: 38 in long, rated 20–40 lbf. */
export function equipmentItem(overrides: Partial<EquipmentView> = {}): EquipmentView {
  return {
    id: 1,
    label: 'White',
    kind: 'band',
    bandSpec: {
      minForceN: 88.96,
      maxForceN: 177.93,
      restLengthMm: 965.2,
      maxElongationMm: 2_895.6,
    },
    lengthIn: 38,
    widthIn: 0.5,
    thicknessIn: 0.05,
    ratedLbfMin: 20,
    ratedLbfMax: 40,
    stiffnessLbf: 12.5,
    lambdaHi: 3,
    lambdaLo: 1.6,
    lambdaLoBasis: 'ratio_half_force',
    forceModel: 'neo_hookean_v1',
    workingLoadLbf: null,
    routing: null,
    handling: null,
    notes: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

/** The band-force read: the modelled range in lbf. */
export function equipmentForce(overrides: Partial<EquipmentForceView> = {}): EquipmentForceView {
  return {
    equipmentId: 1,
    label: 'White',
    forceRangeLbf: { minLbf: 21.4, maxLbf: 35.5 },
    stiffnessLbf: 12.5,
    lambdaHi: 3,
    lambdaLo: 1.6,
    lambdaLoBasis: 'ratio_half_force',
    forceModel: 'neo_hookean_v1',
    notes: null,
    ...overrides,
  };
}

/**
 * One calibration row (W8). The default is the plan's own worked example: eight
 * reps at 2 in reserve is 16 on the 0–100 strength scale, the owner rated the
 * session 7.0, so the calibration Δ is +5.4. No linked health session, no
 * device export — those cells are dashes until the owner's Edge has data.
 */
export function effortRow(overrides: Partial<WorkoutEffortRowView> = {}): WorkoutEffortRowView {
  return {
    ref: 'ref-upper-a',
    date: '2026-12-02',
    title: 'Upper A',
    felt: 7,
    strength: 16,
    hr: null,
    strain: null,
    delta: 5.4,
    ...overrides,
  };
}

/** The calibration read: rows newest first, and the window it applied. */
export function effortView(
  rows: WorkoutEffortRowView[] = [effortRow()],
  days = 28,
): WorkoutEffortView {
  return { days, rows };
}

/** Six matched sessions, newest first — enough for the Δ line to be drawn. */
export function matchedEffortRows(): WorkoutEffortRowView[] {
  return [
    effortRow({ ref: 's1', date: '2026-12-02', felt: 7, strength: 62, delta: 0.8, hr: 48 }),
    effortRow({ ref: 's2', date: '2026-11-30', felt: 6, strength: 60, delta: 0, hr: 40 }),
    effortRow({ ref: 's3', date: '2026-11-27', felt: 6.5, strength: 61, delta: 0.4, hr: 55 }),
    effortRow({ ref: 's4', date: '2026-11-24', felt: 8, strength: 75, delta: 0.5, hr: 60 }),
    effortRow({ ref: 's5', date: '2026-11-21', felt: 5, strength: 52, delta: -0.2, hr: 30 }),
    effortRow({
      ref: 's6',
      date: '2026-11-18',
      felt: 7.5,
      strength: 70,
      delta: 0.5,
      hr: null,
      strain: 11,
    }),
  ];
}
