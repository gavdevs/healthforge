import { describe, expect, it } from 'vitest';

import {
  expandLegacyTag,
  FAMILY_OF_FINE,
  FINE_MUSCLE_TAGS,
  FINE_TAGS_BY_FAMILY,
  familyOfTag,
  isFineMuscleTag,
  isMuscleFamily,
  LEGACY_NINE_OF,
  LEGACY_TO_FINE,
  legacyTagWeight,
  MUSCLE_FAMILIES,
  rollUpFamilies,
} from './muscleTaxonomy';

describe('fine muscle taxonomy', () => {
  it('has 14 fine tags and 6 families', () => {
    expect(FINE_MUSCLE_TAGS).toHaveLength(14);
    expect(MUSCLE_FAMILIES).toHaveLength(6);
  });

  it('gives every fine tag exactly one family', () => {
    for (const tag of FINE_MUSCLE_TAGS) {
      expect(FAMILY_OF_FINE[tag]).toBe(familyOfTag(tag));
      expect(MUSCLE_FAMILIES).toContain(FAMILY_OF_FINE[tag]);
    }
  });

  it('partitions the 14 tags across the six families', () => {
    const members = MUSCLE_FAMILIES.flatMap((family) => FINE_TAGS_BY_FAMILY[family]);
    expect(members).toHaveLength(14);
    expect(new Set(members).size).toBe(14);
    expect(new Set(members)).toEqual(new Set(FINE_MUSCLE_TAGS));
    for (const tag of members) {
      expect(FAMILY_OF_FINE[tag]).toBe(
        MUSCLE_FAMILIES.find((family) => FINE_TAGS_BY_FAMILY[family].includes(tag)),
      );
    }
  });

  it('maps each of the 14 fine tags to the legacy nine, with exactly three nulls', () => {
    expect(Object.keys(LEGACY_NINE_OF)).toHaveLength(14);
    const nulls = FINE_MUSCLE_TAGS.filter((tag) => LEGACY_NINE_OF[tag] === null);
    expect(nulls).toEqual(['forearms', 'calves', 'adductors']);
  });

  it('expands the legacy nine: identity for eight, three delt heads for shoulders', () => {
    for (const legacy of [
      'chest',
      'back',
      'quads',
      'hamstrings',
      'glutes',
      'biceps',
      'triceps',
      'core',
    ] as const) {
      expect(expandLegacyTag(legacy)).toEqual([legacy]);
    }
    expect(expandLegacyTag('shoulders')).toEqual(['front-delts', 'side-delts', 'rear-delts']);
    expect(LEGACY_TO_FINE.shoulders).toEqual(['front-delts', 'side-delts', 'rear-delts']);
  });

  it('gives a collapsed coarse tag an even share: shoulders 1/3, identity 1', () => {
    expect(legacyTagWeight('shoulders')).toBe(1 / 3);
    expect(legacyTagWeight('chest')).toBe(1);
    expect(legacyTagWeight('core')).toBe(1);
  });

  it('is strict about unknown tags and families', () => {
    expect(isFineMuscleTag('chest')).toBe(true);
    expect(isFineMuscleTag('nope')).toBe(false);
    expect(isMuscleFamily('legs')).toBe(true);
    expect(isMuscleFamily('nope')).toBe(false);
    expect(() => familyOfTag('nope')).toThrow('unknown muscle tag "nope"');
  });

  it('rolls fine rows up to family totals equal to the sum of their rows', () => {
    const rows = [
      { group: 'front-delts', volumeKg: 800, setCount: 4 / 3 },
      { group: 'side-delts', volumeKg: 800, setCount: 4 / 3 },
      { group: 'rear-delts', volumeKg: 800, setCount: 4 / 3 },
      { group: 'triceps', volumeKg: 960, setCount: 3 },
      { group: 'chest', volumeKg: 2_400, setCount: 4 },
      { group: 'quads', volumeKg: 4_000, setCount: 2 },
    ];
    const families = rollUpFamilies(rows);
    const byFamily = new Map(families.map((row) => [row.family, row]));
    expect(byFamily.get('shoulders')).toMatchObject({ volumeKg: 2_400, setCount: 4 });
    expect(byFamily.get('arms')).toMatchObject({ volumeKg: 960, setCount: 3 });
    expect(byFamily.get('chest')).toMatchObject({ volumeKg: 2_400, setCount: 4 });
    expect(byFamily.get('legs')).toMatchObject({ volumeKg: 4_000, setCount: 2 });
    // volume descending, family name as the tiebreak
    expect(families.map((row) => row.family)).toEqual(['legs', 'chest', 'shoulders', 'arms']);
    for (const family of families) {
      const fine = rows.filter((row) => familyOfTag(row.group) === family.family);
      expect(family.volumeKg).toBe(fine.reduce((sum, row) => sum + row.volumeKg, 0));
      expect(family.setCount).toBeCloseTo(
        fine.reduce((sum, row) => sum + row.setCount, 0),
        12,
      );
    }
  });

  it('breaks volume ties by family name', () => {
    const rows = [
      { group: 'biceps', volumeKg: 100, setCount: 1 },
      { group: 'chest', volumeKg: 100, setCount: 1 },
    ];
    expect(rollUpFamilies(rows).map((row) => row.family)).toEqual(['arms', 'chest']);
  });
});
