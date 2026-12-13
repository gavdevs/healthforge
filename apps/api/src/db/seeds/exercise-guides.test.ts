// The authored guides (card t_9692af91, plan §4A/§7.2). Two things are pinned
// here: the prose is complete for every movement the library ships (a
// half-written guide file cannot ship), and every demo link is the one the
// committed catalogue captured — a hand-typed URL fails the drift check
// instead of quietly sending the owner to a dead clip.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import {
  HarambeExerciseCardSchema,
  importExercises,
} from '../../features/workouts/exercise-import';
import { createDb, type Db, migrateDb } from '../client';
import {
  applyExerciseGuides,
  EXERCISE_GUIDES,
  GUIDE_SOURCE,
  guideCuesMd,
  guideInstructionsMd,
} from './exercise-guides';

const MIGRATIONS = new URL('../migrations', import.meta.url).pathname;
const CATALOGUE_URL = new URL(
  '../../../../../docs/research/harambe-catalogue/exercises.json',
  import.meta.url,
);
const RAW = JSON.parse(readFileSync(CATALOGUE_URL, 'utf8')) as Array<{
  base_movement: string;
  video_url?: string | null;
}>;
const CARDS = HarambeExerciseCardSchema.array().parse(RAW);
const MOVEMENTS = importExercises(CARDS);

/** The catalogue's own collapse rule: the first card for a movement wins. */
const CATALOGUE_DEMO = new Map<string, string>();
for (const card of RAW) {
  if (card.video_url != null && !CATALOGUE_DEMO.has(card.base_movement)) {
    CATALOGUE_DEMO.set(card.base_movement, card.video_url);
  }
}

function migrated(): Db {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  return db;
}

describe('exercise guides', () => {
  it('covers all 51 library movements with steps and cues in the plan shape', () => {
    expect(MOVEMENTS).toHaveLength(51);
    expect(Object.keys(EXERCISE_GUIDES)).toHaveLength(51);
    for (const movement of MOVEMENTS) {
      const guide = EXERCISE_GUIDES[movement.name];
      expect(guide, `no guide for ${movement.name}`).toBeDefined();
      if (guide === undefined) continue;
      expect(guide.steps.length).toBeGreaterThanOrEqual(3);
      expect(guide.steps.length).toBeLessThanOrEqual(5);
      expect(guide.cues.length).toBeGreaterThanOrEqual(2);
      expect(guide.cues.length).toBeLessThanOrEqual(3);
      // stored as markdown: an ordered list of steps, a bullet list of cues
      expect(guideInstructionsMd(guide)).toMatch(/^1\. .+\n2\. .+/);
      expect(guideCuesMd(guide)).toMatch(/^- .+/);
    }
  });

  it('takes every demo link verbatim from the committed catalogue', () => {
    // the same collapse rule the library row uses: the first card wins
    for (const movement of MOVEMENTS) {
      const guide = EXERCISE_GUIDES[movement.name];
      expect(guide?.demoUrl, `no demo for ${movement.name}`).toBe(
        CATALOGUE_DEMO.get(movement.name),
      );
      expect(guide?.demoSource).toBe('harambe_site');
      expect(guide?.demoMedia).toBe('linked');
      expect(guide?.demoUrl).toMatch(/^https:\/\//);
    }
  });

  it('carries the plate safety line on every movement that uses a plate', () => {
    const SAFETY = 'Never step off the plate while bands are under tension';
    let plateMovements = 0;
    for (const movement of MOVEMENTS) {
      const guide = EXERCISE_GUIDES[movement.name];
      if (guide === undefined) continue;
      if (!movement.equipment.includes('platform')) continue;
      plateMovements += 1;
      const text = [...guide.steps, ...guide.cues].join('\n');
      expect(text, `${movement.name} is missing the plate safety line`).toContain(SAFETY);
    }
    // most of the library stands on the plate — the door-anchor and bodyweight
    // movements do not, and they must not carry a plate warning
    expect(plateMovements).toBe(
      MOVEMENTS.filter((movement) => movement.equipment.includes('platform')).length,
    );
    expect(plateMovements).toBeGreaterThan(40);
    // and it is not sprayed onto the bodyweight rows
    expect(EXERCISE_GUIDES['Push-ups']?.cues).not.toContain(SAFETY);
    expect(EXERCISE_GUIDES['Copenhagen Adductor']?.cues).not.toContain(SAFETY);
  });

  it('fills the guide columns at boot, idempotently', () => {
    const db = migrated();
    expect(applyExerciseGuides(db)).toBe(51);
    // a second boot writes nothing
    expect(applyExerciseGuides(db)).toBe(0);

    const row = db.$client
      .prepare(
        `SELECT instructions_md, cues_md, demo_url, demo_source, demo_media, source, source_url
           FROM exercises WHERE name = 'Z Press'`,
      )
      .get() as {
      instructions_md: string;
      cues_md: string;
      demo_url: string;
      demo_source: string;
      demo_media: string;
      source: string;
      source_url: string | null;
    };
    expect(row.instructions_md.split('\n').length).toBeGreaterThanOrEqual(3);
    expect(row.instructions_md).toContain('1. Sit on the floor');
    expect(row.cues_md).toContain('- Bar finishes over the ears');
    expect(row.demo_url).toBe(EXERCISE_GUIDES['Z Press']?.demoUrl);
    expect(row.demo_source).toBe('harambe_site');
    expect(row.demo_media).toBe('linked');
    expect(row.source).toBe(GUIDE_SOURCE);
    expect(row.source_url).toBeNull();

    // every one of the 51 rows is complete, none of the 14 starter rows is touched
    const counts = db.$client
      .prepare(
        `SELECT
           SUM(CASE WHEN instructions_md IS NOT NULL THEN 1 ELSE 0 END) AS with_guide,
           COUNT(*) AS total
         FROM exercises`,
      )
      .get() as { with_guide: number; total: number };
    expect(counts.total).toBe(65);
    expect(counts.with_guide).toBe(51);
  });

  it('refuses to apply against a library that is missing a movement', () => {
    const db = migrated();
    db.$client.prepare("DELETE FROM exercises WHERE name = 'Z Press'").run();
    expect(() => applyExerciseGuides(db)).toThrow(/no library row: Z Press/);
  });
});
