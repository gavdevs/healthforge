// The Harambe exercise library import (owner card t_a90b41c1, D4). The
// captured catalogue (docs/research/harambe-catalogue/exercises.json, 58 demo
// cards) collapses to 51 movements — one row per `base_movement` — with the
// card's `setup` copied verbatim and its fine muscle tags carried through.
//
// Every failure throws with the offending card id, tag or field: an unmapped
// vendor tag, a card whose canonical tags disagree with its vendor tags, a tag
// outside the taxonomy, a non-bodyweight card with no setup, a card whose name
// is not its base movement, duplicate names, or the wrong card/movement count.
// There is deliberately no I/O here; scripts/import-harambe-exercises.ts reads
// the JSON and the migration mirrors this output (pinned by a drift test).

import { type FineMuscleTag, isFineMuscleTag } from '@healthforge/shared/utils';
import { z } from 'zod';

export const HarambeExerciseCardSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  base_movement: z.string(),
  /** absent / null on the two cards the vendor publishes no setup for */
  setup: z.enum(['singled', 'doubled']).nullish(),
  equipment: z.array(z.string()).default([]),
  muscle_groups: z.array(z.string()).default([]),
  muscle_groups_vendor: z.array(z.string()).default([]),
  muscle_groups_derived: z.boolean().optional(),
});
export type HarambeExerciseCard = z.infer<typeof HarambeExerciseCardSchema>;

export type MovementSetup = 'singled' | 'doubled' | null;

export interface ImportedMovement {
  name: string;
  setup: MovementSetup;
  muscleGroups: FineMuscleTag[];
  equipment: string[];
  cardIds: string[];
}

export const HARAMBE_CARD_COUNT = 58;
export const HARAMBE_MOVEMENT_COUNT = 51;

/** The 13 vendor strings observed in the capture, mapped to fine tags. */
export const VENDOR_MUSCLE_TO_FINE: Record<string, FineMuscleTag> = {
  Back: 'back',
  Chest: 'chest',
  'Front Delts': 'front-delts',
  'Side Delts': 'side-delts',
  'Rear Delts': 'rear-delts',
  Biceps: 'biceps',
  Triceps: 'triceps',
  Forearms: 'forearms',
  Core: 'core',
  Glutes: 'glutes',
  Quads: 'quads',
  Hamstrings: 'hamstrings',
  Calves: 'calves',
};

function parseCards(raw: unknown, violations: string[]): HarambeExerciseCard[] {
  const parsed = z.array(HarambeExerciseCardSchema).safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      violations.push(`card ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    }
    return [];
  }
  return parsed.data;
}

function validateCardTags(card: HarambeExerciseCard, violations: string[]): FineMuscleTag[] {
  const canonical: FineMuscleTag[] = [];
  const seen = new Set<string>();
  for (const tag of card.muscle_groups) {
    if (!seen.has(tag)) {
      seen.add(tag);
      if (!isFineMuscleTag(tag)) {
        violations.push(`card "${card.id}": muscle tag "${tag}" is not in the fine taxonomy`);
      } else {
        canonical.push(tag);
      }
    }
  }

  const vendorTags = card.muscle_groups_vendor;
  const mapped: FineMuscleTag[] = [];
  const mappedSeen = new Set<string>();
  for (const vendor of vendorTags) {
    const fine = VENDOR_MUSCLE_TO_FINE[vendor];
    if (fine === undefined) {
      violations.push(`card "${card.id}": vendor muscle tag "${vendor}" has no fine mapping`);
      continue;
    }
    if (!mappedSeen.has(fine)) {
      mappedSeen.add(fine);
      mapped.push(fine);
    }
  }

  // The one documented exception: the vendor shipped an empty tag list for
  // Standing Band Adduction and flagged the canonical tag as derived.
  const derivedException =
    card.muscle_groups_derived === true && vendorTags.length === 0 && card.muscle_groups.length > 0;
  if (!derivedException) {
    const left = [...canonical].sort().join(',');
    const right = [...mapped].sort().join(',');
    if (left !== right) {
      violations.push(
        `card "${card.id}": muscle_groups [${canonical.join(', ')}] disagree with muscle_groups_vendor [${vendorTags.join(', ')}] → [${mapped.join(', ')}]`,
      );
    }
  }
  return canonical;
}

function collapse(cards: readonly HarambeExerciseCard[], violations: string[]): ImportedMovement[] {
  const movements = new Map<
    string,
    {
      name: string;
      setup: MovementSetup;
      muscleGroups: FineMuscleTag[];
      equipment: Set<string>;
      cardIds: string[];
    }
  >();

  for (const card of cards) {
    if (card.name !== card.base_movement) {
      violations.push(
        `card "${card.id}": name "${card.name}" is not its base_movement "${card.base_movement}"`,
      );
    }
    const setup: MovementSetup = card.setup ?? null;
    if (setup === null) {
      const bodyweightOnly = card.equipment.length === 1 && card.equipment[0] === 'bodyweight';
      if (!bodyweightOnly) {
        violations.push(
          `card "${card.id}": no setup but equipment is not bodyweight-only (${card.equipment.join(', ') || 'none'}) — a data gap, not something to derive`,
        );
      }
    }
    const muscleGroups = validateCardTags(card, violations);
    if (card.base_movement === '') continue;

    const existing = movements.get(card.base_movement);
    if (existing === undefined) {
      movements.set(card.base_movement, {
        name: card.base_movement,
        setup,
        muscleGroups,
        equipment: new Set(card.equipment),
        cardIds: [card.id],
      });
      continue;
    }
    existing.cardIds.push(card.id);
    for (const token of card.equipment) existing.equipment.add(token);
    if (existing.setup !== setup) {
      violations.push(
        `movement "${card.base_movement}": cards disagree on setup (${String(existing.setup)} vs ${String(setup)} at card "${card.id}")`,
      );
    }
    const agreed = [...existing.muscleGroups].sort().join(',');
    const candidate = [...muscleGroups].sort().join(',');
    if (agreed !== candidate) {
      violations.push(
        `movement "${card.base_movement}": cards disagree on muscle tags ([${agreed}] vs [${candidate}] at card "${card.id}")`,
      );
    }
  }

  const rows = [...movements.values()].map((movement) => ({
    name: movement.name,
    setup: movement.setup,
    muscleGroups: movement.muscleGroups,
    equipment: [...movement.equipment].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    cardIds: movement.cardIds,
  }));
  rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const names = new Set<string>();
  for (const row of rows) {
    if (names.has(row.name)) violations.push(`duplicate movement name "${row.name}"`);
    names.add(row.name);
  }
  return rows;
}

function analyse(raw: unknown): { violations: string[]; movements: ImportedMovement[] } {
  if (!Array.isArray(raw)) {
    return { violations: ['the exercise file is not a JSON array'], movements: [] };
  }
  const violations: string[] = [];
  if (raw.length !== HARAMBE_CARD_COUNT) {
    violations.push(`card count ${raw.length}, expected ${HARAMBE_CARD_COUNT}`);
  }
  const cards = parseCards(raw, violations);
  const movements = collapse(cards, violations);
  if (movements.length !== HARAMBE_MOVEMENT_COUNT) {
    violations.push(`movement count ${movements.length}, expected ${HARAMBE_MOVEMENT_COUNT}`);
  }
  return { violations, movements };
}

/** Every violation in the file, in order — what `--check` prints. */
export function validateExerciseCards(raw: unknown): string[] {
  return analyse(raw).violations;
}

/** The 51 movement rows; throws every violation when the file does not hold. */
export function importExercises(raw: unknown): ImportedMovement[] {
  const { violations, movements } = analyse(raw);
  if (violations.length > 0) throw new Error(violations.join('\n'));
  return movements;
}
