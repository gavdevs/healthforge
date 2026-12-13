// The fine muscle taxonomy (owner decision, card t_a90b41c1): 14 canonical
// fine tags grouped into 6 families for roll-up totals, plus the legacy-nine
// map the one-time migration uses. The catalogue capture
// (docs/research/harambe-catalogue/catalogue.json) is the source of truth for
// both vocabularies; this module is the typed, dependency-free mirror.

/** The 14 canonical fine tags — the only tags a row may store. */
export const FINE_MUSCLE_TAGS = [
  'chest',
  'back',
  'front-delts',
  'side-delts',
  'rear-delts',
  'biceps',
  'triceps',
  'forearms',
  'core',
  'glutes',
  'quads',
  'hamstrings',
  'calves',
  'adductors',
] as const;
export type FineMuscleTag = (typeof FINE_MUSCLE_TAGS)[number];

/** The six families volume history rolls up through. */
export const MUSCLE_FAMILIES = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs'] as const;
export type MuscleFamily = (typeof MUSCLE_FAMILIES)[number];

/** Every fine tag belongs to exactly one family. */
export const FAMILY_OF_FINE: Record<FineMuscleTag, MuscleFamily> = {
  chest: 'chest',
  back: 'back',
  'front-delts': 'shoulders',
  'side-delts': 'shoulders',
  'rear-delts': 'shoulders',
  biceps: 'arms',
  triceps: 'arms',
  forearms: 'arms',
  core: 'core',
  glutes: 'legs',
  quads: 'legs',
  hamstrings: 'legs',
  calves: 'legs',
  adductors: 'legs',
};

/** The families' member tags — a partition of FINE_MUSCLE_TAGS. */
export const FINE_TAGS_BY_FAMILY: Record<MuscleFamily, readonly FineMuscleTag[]> = {
  chest: ['chest'],
  back: ['back'],
  shoulders: ['front-delts', 'side-delts', 'rear-delts'],
  arms: ['biceps', 'triceps', 'forearms'],
  core: ['core'],
  legs: ['glutes', 'quads', 'hamstrings', 'calves', 'adductors'],
};

/** The coarse vocabulary the seeded library shipped with before this change. */
export type LegacyNineTag =
  | 'chest'
  | 'back'
  | 'shoulders'
  | 'quads'
  | 'hamstrings'
  | 'glutes'
  | 'biceps'
  | 'triceps'
  | 'core';

/**
 * Fine → legacy. `forearms`, `calves` and `adductors` have no home in the
 * nine; they are `null`, never force-fitted into a neighbour.
 */
export const LEGACY_NINE_OF: Record<FineMuscleTag, LegacyNineTag | null> = {
  chest: 'chest',
  back: 'back',
  'front-delts': 'shoulders',
  'side-delts': 'shoulders',
  'rear-delts': 'shoulders',
  biceps: 'biceps',
  triceps: 'triceps',
  forearms: null,
  core: 'core',
  glutes: 'glutes',
  quads: 'quads',
  hamstrings: 'hamstrings',
  calves: null,
  adductors: null,
};

/**
 * Legacy → fine. Applied exactly once, by migration 0012. Eight tags are
 * identity; `shoulders` expands to all three delt heads, each carrying a
 * `legacyTagWeight` of 1/3 so the family total stays the old coarse total.
 */
export const LEGACY_TO_FINE: Record<LegacyNineTag, readonly FineMuscleTag[]> = {
  chest: ['chest'],
  back: ['back'],
  shoulders: ['front-delts', 'side-delts', 'rear-delts'],
  quads: ['quads'],
  hamstrings: ['hamstrings'],
  glutes: ['glutes'],
  biceps: ['biceps'],
  triceps: ['triceps'],
  core: ['core'],
};

export function isFineMuscleTag(value: string): value is FineMuscleTag {
  return (FINE_MUSCLE_TAGS as readonly string[]).includes(value);
}

export function isMuscleFamily(value: string): value is MuscleFamily {
  return (MUSCLE_FAMILIES as readonly string[]).includes(value);
}

/** A fine tag's family; anything else is a programming/data error. */
export function familyOfTag(tag: string): MuscleFamily {
  if (!isFineMuscleTag(tag)) throw new Error(`unknown muscle tag "${tag}"`);
  return FAMILY_OF_FINE[tag];
}

export function expandLegacyTag(tag: LegacyNineTag): readonly FineMuscleTag[] {
  return LEGACY_TO_FINE[tag];
}

/** The share of a legacy tag each of its fine tags carries (1/|expansion|). */
export function legacyTagWeight(tag: LegacyNineTag): number {
  return 1 / expandLegacyTag(tag).length;
}

export type MuscleVolumeRow = {
  group: string;
  volumeKg: number;
  setCount: number;
};

/**
 * Roll fine buckets up to families. The family total is the sum of its fine
 * tags by construction, and sorting matches the fine table (volume descending,
 * family name as the tiebreak).
 */
export function rollUpFamilies(
  rows: ReadonlyArray<MuscleVolumeRow>,
): Array<{ family: MuscleFamily; volumeKg: number; setCount: number }> {
  const totals = new Map<MuscleFamily, { volumeKg: number; setCount: number }>();
  for (const row of rows) {
    const family = familyOfTag(row.group);
    const bucket = totals.get(family) ?? { volumeKg: 0, setCount: 0 };
    bucket.volumeKg += row.volumeKg;
    bucket.setCount += row.setCount;
    totals.set(family, bucket);
  }
  return [...totals.entries()]
    .map(([family, totalsForFamily]) => ({ family, ...totalsForFamily }))
    .sort((a, b) => b.volumeKg - a.volumeKg || a.family.localeCompare(b.family));
}
