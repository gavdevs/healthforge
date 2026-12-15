// The band ladder read service (P19): one payload over the pure shared
// ladder, consumed by the web's equipment.ladder query and the MCP
// get_band_ladder tool. It reads the owner's equipment labels (there is no
// catalog id) and the newest logged band set; it never writes progression
// into a plan and never invents a force for a spacer or rope.
//
// The newest logged band stack comes from the SESSION TREE (0017/0018) — that is
// where `log_workout`, the web logger and the phone write since W10 — with the
// `workout_logs` archive as the fallback for a stack that exists only there
// (card t_61eb090d). The archive stays readable; it just stopped being the source.

import type {
  BandLadderView,
  BandStack,
  BandStackItem,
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
 * One `workout_logs` row's stack, scanned newest log first — the archive
 * fallback, for a stack that exists only there. A log's own sets are positional,
 * so the last band set in it is the latest in that session.
 */
function archivedBandStack(db: Db): BandStack | null {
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

/** The set row the newest-band-stack read needs: its hoisted setup and its legacy JSON. */
interface StackSetRow {
  set_id: number;
  rom_mm: number | null;
  doubled: number;
  orientation: string | null;
  spacers: number | null;
  setup_variance: number;
  legacy_band_setup: string | null;
}

/** One entry of a varianced set's `legacy_band_setup`, as `migrate-workout-logs.ts` left it. */
interface LegacyStackEntry {
  equipmentId: number;
  doubled: number | boolean;
  orientation?: string | null;
  attachment?: string | null;
  spacers?: number | null;
}

/** A JSON column as stored: better-sqlite3 hands back text, drizzle may hand back objects. */
function parseJsonColumn<T>(value: unknown, fallback: T): T {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return (value ?? fallback) as T;
}

/**
 * The setup the whole stack shares, when 0018 could hoist one (§13): a live set
 * always carries one setup object, and a migrated stack whose entries all agreed
 * was hoisted onto the row the same way.
 */
function hoistedSetup(
  row: StackSetRow,
): Pick<BandStackItem, 'doubled' | 'orientation' | 'spacers'> {
  return {
    doubled: row.doubled !== 0,
    orientation: row.orientation as BandStackItem['orientation'],
    spacers: row.spacers,
  };
}

/**
 * The stack a session-tree set carried, in the ladder's shape (a `BandStack`).
 *
 * Both a set's `workout_set_bands` rows (every live set) and its
 * `legacy_band_setup` JSON (a migrated set whose per-band setup disagreed, §13)
 * are band evidence; `session-summary.ts` reads them the same way.
 *
 * A set with one setup — live, or migrated with agreeing entries — takes that
 * setup on every band, because that is exactly what 0018's hoist recorded. A
 * varianced migrated set has no single setup, so this reads each entry's own
 * `doubled`/`orientation`/`spacers` out of the JSON instead of hoisting one
 * entry's onto the whole stack. That is the honest answer and the ladder already
 * knows what to do with it: `stepForStack` refuses a stack whose members
 * disagree about doubling (no rung), rather than guessing a rung the owner was
 * not on.
 *
 * `attachment` stays null here: 0018 lifted attachments to the set's plural
 * list, which this shape has no room for, and the rung never reads them.
 */
function stackOfSet(db: Db, row: StackSetRow): BandStack {
  const bandRows = db.$client
    .prepare('SELECT equipment_id FROM workout_set_bands WHERE set_id = ? ORDER BY position')
    .all(row.set_id) as Array<{ equipment_id: number }>;
  const legacy = parseJsonColumn<LegacyStackEntry[]>(row.legacy_band_setup, []);
  const varianced = row.setup_variance !== 0;
  const byId = new Map(legacy.map((entry) => [entry.equipmentId, entry]));

  // band rows are the live stack; a varianced set whose entries named rows the
  // library has since lost has only the JSON left, so that order stands in
  const equipmentIds =
    bandRows.length > 0
      ? bandRows.map((band) => band.equipment_id)
      : legacy.map((e) => e.equipmentId);

  const stack: BandStackItem[] = equipmentIds.map((equipmentId) => {
    const entry = varianced ? byId.get(equipmentId) : undefined;
    if (entry === undefined) {
      return { equipmentId, ...hoistedSetup(row), attachment: null };
    }
    return {
      equipmentId,
      doubled: entry.doubled === 1 || entry.doubled === true,
      orientation: (entry.orientation ?? null) as BandStackItem['orientation'],
      spacers: entry.spacers ?? null,
      attachment: null,
    };
  });
  return { stack, romMm: row.rom_mm };
}

/**
 * The newest logged band stack: the session tree first, the archive as the
 * fallback.
 *
 * The tree order is the recency of a set — its session's date, then when that
 * session ended (or was created), then the session, then the exercise slot, then
 * the set's own position — so the answer is the last band set the owner logged,
 * exactly as the archive scan read the last set of the newest log. Abandoned
 * sessions are not work and never decide the rung.
 *
 * Exported for the read's own fence: `bandLadder` is the surface, this is the
 * one fact behind the current rung.
 */
export function newestBandStack(db: Db): BandStack | null {
  const row = db.$client
    .prepare(
      `SELECT ws.id AS set_id, ws.rom_mm AS rom_mm, ws.doubled AS doubled,
              ws.orientation AS orientation, ws.spacers AS spacers,
              ws.setup_variance AS setup_variance, ws.legacy_band_setup AS legacy_band_setup
         FROM workout_sets ws
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status <> 'abandoned'
          AND (ws.legacy_band_setup IS NOT NULL
               OR EXISTS (SELECT 1 FROM workout_set_bands b WHERE b.set_id = ws.id))
        ORDER BY s.date DESC, COALESCE(s.ended_at, s.created_at) DESC, s.id DESC,
                 se.position DESC, ws.position DESC
        LIMIT 1`,
    )
    .get() as StackSetRow | undefined;
  if (row !== undefined) {
    const stack = stackOfSet(db, row);
    // a set whose stack names no band at all is not an answer; the archive may
    // still hold one, and a rung invented from an empty stack would not be
    if (stack.stack.length > 0) return stack;
  }
  return archivedBandStack(db);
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
 * (a what-if); otherwise the newest logged band set does — read from the
 * session tree, or from the archive for a stack that only exists there — and no
 * band logs means no current rung. An explicit step outside the owner ladder is
 * a BAD_REQUEST naming the bands the owner does not own.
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
