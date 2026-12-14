// The band ladder read service (P19): one payload over the pure shared
// ladder, consumed by the web's equipment.ladder query and the MCP
// get_band_ladder tool. It reads the owner's equipment labels (there is no
// catalog id) and the newest logged band set; it never writes progression
// into a plan and never invents a force for a spacer or rope.

import type {
  BandLadderView,
  BandStack,
  LadderStepView,
  LoggedExercise,
} from '@healthforge/shared/schemas';
import {
  bandIdForLabel,
  LADDER_BANDS,
  LADDER_RUNGS,
  LADDER_SETUP,
  type LadderBandId,
  type LadderStackBand,
  type LadderStep,
  nextLadderStep,
  ownerLadder,
  previousLadderStep,
  stepForStack,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';

import type { Db } from '../../db/client';
import { listEquipment } from './service';

interface LogRow {
  exercises: unknown;
}

function bandLabel(id: LadderBandId): string {
  return LADDER_BANDS.find((band) => band.id === id)?.label ?? id;
}

/** Equipment labels that map to a published colour, plus the honest leftovers. */
function ownedBands(db: Db): { owned: Set<LadderBandId>; unmatchedBands: string[] } {
  const owned = new Set<LadderBandId>();
  const unmatchedBands: string[] = [];
  for (const item of listEquipment(db)) {
    if (item.kind !== 'band') continue;
    const id = bandIdForLabel(item.label);
    if (id === null) unmatchedBands.push(item.label);
    else owned.add(id);
  }
  return { owned, unmatchedBands };
}

function parseExercises(value: unknown): LoggedExercise[] {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as LoggedExercise[];
    } catch {
      return [];
    }
  }
  return Array.isArray(value) ? (value as LoggedExercise[]) : [];
}

/**
 * The newest logged band stack, scanned newest log first. A log's own sets
 * are positional, so the last band set in it is the latest in that session.
 */
function newestBandStack(db: Db): BandStack | null {
  const rows = db.$client
    .prepare(
      `SELECT exercises FROM workout_logs
       WHERE exercises LIKE '%"equipment"%'
       ORDER BY created_at DESC, id DESC LIMIT 100`,
    )
    .all() as LogRow[];
  for (const row of rows) {
    let candidate: BandStack | null = null;
    for (const exercise of parseExercises(row.exercises)) {
      for (const set of exercise.sets) {
        if (set.equipment != null) candidate = set.equipment;
      }
    }
    if (candidate !== null) return candidate;
  }
  return null;
}

function stepView(step: LadderStep, currentId: number | null): LadderStepView {
  const { rung } = step;
  return {
    id: rung.id,
    label: rung.label,
    bands: [...rung.bands],
    lbfSingled: [rung.lbfSingled[0], rung.lbfSingled[1]],
    lbfDoubled: [rung.lbfDoubled[0], rung.lbfDoubled[1]],
    current: rung.id === currentId,
  };
}

/** The rung a logged stack sits on, resolving equipment ids to colours by label. */
function currentStep(db: Db, steps: readonly LadderStep[], stack: BandStack): LadderStep | null {
  const byId = new Map(listEquipment(db).map((item) => [item.id, item]));
  const members: LadderStackBand[] = [];
  for (const item of stack.stack) {
    const row = byId.get(item.equipmentId);
    if (row === undefined || row.kind !== 'band') return null;
    const bandId = bandIdForLabel(row.label);
    if (bandId === null) return null;
    members.push({ bandId, doubled: item.doubled });
  }
  return stepForStack(steps, members);
}

/**
 * The ladder payload. `fromStepId` anchors the current rung explicitly
 * (a what-if); otherwise the newest logged band set does, and no band logs
 * means no current rung. An explicit step outside the owner ladder is a
 * BAD_REQUEST naming the bands the owner does not own.
 */
export function bandLadder(db: Db, fromStepId?: number): BandLadderView {
  const { owned, unmatchedBands } = ownedBands(db);
  const steps = ownerLadder(owned);

  let current: LadderStep | null = null;
  if (fromStepId !== undefined) {
    current = steps.find((step) => step.rung.id === fromStepId) ?? null;
    if (current === null) {
      const rung = LADDER_RUNGS.find((candidate) => candidate.id === fromStepId);
      if (rung === undefined) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `ladder step ${fromStepId} does not exist`,
        });
      }
      const unowned = rung.bands.filter((band) => !owned.has(band)).map(bandLabel);
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `ladder step ${fromStepId} (${rung.label}) needs ${unowned.join(', ')} — the owner does not own ${unowned.length === 1 ? 'it' : 'them'}`,
      });
    }
  } else {
    const stack = newestBandStack(db);
    if (stack !== null) current = currentStep(db, steps, stack);
  }

  const views = steps.map((step) => stepView(step, current?.rung.id ?? null));
  const viewOf = (step: LadderStep | null): LadderStepView | null =>
    step === null ? null : (views.find((view) => view.id === step.rung.id) ?? null);

  return {
    steps: views,
    current: viewOf(current),
    next: viewOf(current === null ? null : nextLadderStep(steps, current.rung.id)),
    previous: viewOf(current === null ? null : previousLadderStep(steps, current.rung.id)),
    subSteps: {
      spacerShortensLoopIn: LADDER_SETUP.spacerShortensLoopIn,
      spacersPerSet: LADDER_SETUP.spacersPerSet,
      ropeLengthsIn: [...LADDER_SETUP.ropeLengthsIn],
      spacerEffect: LADDER_SETUP.spacerEffect,
      ropeEffect: LADDER_SETUP.ropeEffect,
    },
    excludedRungs: LADDER_RUNGS.length - steps.length,
    unmatchedBands,
  };
}
