// Equipment service (P18): user-authored equipment rows — bands carry a
// force spec, everything else is a label+kind. No bundled catalog, no
// settings: the owner types the numbers off the band's printed labeling
// (or measures with a luggage scale), and every band surface renders them
// as estimates. Edits never rewrite logged history — set snapshots are
// computed at log time in the workouts service, by design.

import type {
  BandForceBandRead,
  BandForceQuery,
  BandForceRead,
  CreateEquipmentInput,
  EquipmentForceView,
  EquipmentUsageView,
  EquipmentView,
  LambdaLoBasis,
  LoggedExercise,
  UpdateEquipmentInput,
} from '@healthforge/shared/schemas';
import {
  BAND_FORCE_MODEL,
  type BandForceBand,
  bandForceAt,
  type ForceStackBand,
  meanForceLbf,
  type StackBand,
  setWork,
  stackRatedRangeLbf,
  strokeLambdas,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { equipment } from '../../db/schema';

interface EquipmentRow {
  id: number;
  label: string;
  kind: string;
  min_force_n: number | null;
  max_force_n: number | null;
  rest_length_mm: number | null;
  max_elongation_mm: number | null;
  length_in: number | null;
  width_in: number | null;
  thickness_in: number | null;
  rated_lbf_min: number | null;
  rated_lbf_max: number | null;
  working_load_lbf: number | null;
  routing: string | null;
  handling: string | null;
  notes: string | null;
  stiffness_lbf: number | null;
  lambda_hi: number | null;
  lambda_lo: number | null;
  lambda_lo_basis: string | null;
  force_model: string | null;
  created_at: number | Date;
  updated_at: number | Date;
}

function asMs(value: number | Date): number {
  return typeof value === 'number' ? value : value.getTime();
}

function rowToView(row: EquipmentRow): EquipmentView {
  const isBand = row.kind === 'band';
  const {
    min_force_n: min,
    max_force_n: max,
    rest_length_mm: rest,
    max_elongation_mm: reach,
  } = row;
  const hasSpec = isBand && min != null && max != null && rest != null && reach != null;
  return {
    id: row.id,
    label: row.label,
    kind: isBand ? 'band' : (row.kind as EquipmentView['kind']),
    bandSpec: hasSpec
      ? { minForceN: min, maxForceN: max, restLengthMm: rest, maxElongationMm: reach }
      : null,
    lengthIn: row.length_in,
    widthIn: row.width_in,
    thicknessIn: row.thickness_in,
    ratedLbfMin: row.rated_lbf_min,
    ratedLbfMax: row.rated_lbf_max,
    stiffnessLbf: row.stiffness_lbf,
    lambdaHi: row.lambda_hi,
    lambdaLo: row.lambda_lo,
    lambdaLoBasis: asLambdaLoBasis(row.lambda_lo_basis),
    forceModel: row.force_model,
    workingLoadLbf: row.working_load_lbf,
    routing: row.routing,
    handling: row.handling,
    notes: row.notes,
    createdAt: asMs(row.created_at),
    updatedAt: asMs(row.updated_at),
  };
}

/** The stored basis tag, typed — an unexpected string reads as "unrecorded". */
function asLambdaLoBasis(value: string | null): LambdaLoBasis | null {
  return value === 'ratio_half_force' || value === 'rig_geometry' ? value : null;
}

/**
 * Every equipment row, picker order (P18): measured bands by minForceN
 * ascending, then label; non-bands after bands, by label. The spec's example —
 * the "light band (2.5 kg)" lists before the "heavy band (15 kg)".
 *
 * A seeded band has no measured force spec yet, and a published rating is not
 * a force value, so it never sorts against a measured one: it comes after the
 * measured bands, in its own published ladder order (Orange → Heavy Green).
 * The rating is a sort key there and nothing else — no volume is ever computed
 * from it.
 */
export function listEquipment(db: Db): EquipmentView[] {
  const rows = db.$client.prepare('SELECT * FROM equipment').all() as EquipmentRow[];
  return rows.map(rowToView).sort((a, b) => {
    const aBand = a.kind === 'band';
    const bBand = b.kind === 'band';
    if (aBand !== bBand) return aBand ? -1 : 1;
    if (aBand && bBand) {
      const aMeasured = a.bandSpec != null;
      const bMeasured = b.bandSpec != null;
      // measured first; then the ladder of the still-unmeasured ones
      if (aMeasured !== bMeasured) return aMeasured ? -1 : 1;
      const key = aMeasured
        ? ((a.bandSpec?.minForceN ?? 0) as number) - (b.bandSpec?.minForceN ?? 0)
        : (a.ratedLbfMin ?? Number.POSITIVE_INFINITY) - (b.ratedLbfMin ?? Number.POSITIVE_INFINITY);
      if (key !== 0) return key;
    }
    return a.label.localeCompare(b.label);
  });
}

export function createEquipment(db: Db, input: CreateEquipmentInput): EquipmentView {
  const spec = input.bandSpec ?? null;
  const inserted = db
    .insert(equipment)
    .values({
      label: input.label,
      kind: input.kind,
      minForceN: spec?.minForceN ?? null,
      maxForceN: spec?.maxForceN ?? null,
      restLengthMm: spec?.restLengthMm ?? null,
      maxElongationMm: spec?.maxElongationMm ?? null,
    })
    .returning({ id: equipment.id })
    .all();
  const id = inserted[0]?.id;
  if (id === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'equipment insert returned no row',
    });
  }
  const row = db.$client.prepare('SELECT * FROM equipment WHERE id = ?').get(id) as
    | EquipmentRow
    | undefined;
  if (row === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'equipment row vanished after insert',
    });
  }
  return rowToView(row);
}

export function updateEquipment(db: Db, input: UpdateEquipmentInput): EquipmentView {
  const existing = db.$client.prepare('SELECT * FROM equipment WHERE id = ?').get(input.id) as
    | EquipmentRow
    | undefined;
  if (existing === undefined) {
    throw new TRPCError({ code: 'NOT_FOUND', message: `equipment ${input.id} not found` });
  }
  const kind = input.kind ?? (existing.kind as EquipmentView['kind']);
  const spec =
    input.bandSpec !== undefined
      ? input.bandSpec
      : kind === 'band'
        ? rowToView(existing).bandSpec
        : null;
  if (kind === 'band' && spec == null) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'a band keeps a force spec — pass bandSpec, or change kind',
    });
  }
  if (kind !== 'band' && spec != null) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'only bands carry a force spec — change kind to band or drop bandSpec',
    });
  }
  db.update(equipment)
    .set({
      label: input.label ?? existing.label,
      kind,
      minForceN: spec?.minForceN ?? null,
      maxForceN: spec?.maxForceN ?? null,
      restLengthMm: spec?.restLengthMm ?? null,
      maxElongationMm: spec?.maxElongationMm ?? null,
      updatedAt: new Date(),
    })
    .where(eq(equipment.id, input.id))
    .run();
  const updated = db.$client
    .prepare('SELECT * FROM equipment WHERE id = ?')
    .get(input.id) as EquipmentRow;
  return rowToView(updated);
}

export function deleteEquipment(db: Db, id: number): { deletedId: number } {
  const existing = db.$client.prepare('SELECT id FROM equipment WHERE id = ?').get(id) as
    | { id: number }
    | undefined;
  if (existing === undefined) {
    throw new TRPCError({ code: 'NOT_FOUND', message: `equipment ${id} not found` });
  }
  // Logged sets keep their snapshots (spec: edits/deletes never rewrite
  // history), so this only removes the row from future pickers.
  db.delete(equipment).where(eq(equipment.id, id)).run();
  return { deletedId: id };
}

/**
 * Resolve a stack's band spec list at log time (P18). The `doubled` flag
 * comes from the set; the force spec comes from the equipment rows as they
 * are *now* — the snapshot rule means later edits leave this log alone.
 * A referenced band with no force spec yields undefined for that slot:
 * the caller stores no volume and reports the missing basis.
 */
export function resolveStack(
  db: Db,
  stack: ReadonlyArray<{ equipmentId: number; doubled: boolean }>,
): { bands: StackBand[]; missingIds: number[]; unknownIds: number[] } {
  const byId = new Map(listEquipment(db).map((item) => [item.id, item]));
  const bands: StackBand[] = [];
  const missingIds: number[] = [];
  const unknownIds: number[] = [];
  for (const item of stack) {
    const row = byId.get(item.equipmentId);
    if (row === undefined) {
      unknownIds.push(item.equipmentId);
      continue;
    }
    if (row.kind !== 'band' || row.bandSpec == null) {
      missingIds.push(item.equipmentId);
      continue;
    }
    bands.push({ band: row.bandSpec, doubled: item.doubled });
  }
  return { bands, missingIds, unknownIds };
}

// ---- band force model v2 (docs/research/band-force-model.md) ----
//
// The stored curve, not the P18 spec: F(λ) = C·(λ − 1/λ²) with C calibrated to
// the published rating. Read-only by design — the numbers a set stores at log
// time stay the P18 snapshot, and nothing here rewrites logged history.

/** The modelled band behind a row, or null when no C has been calibrated. */
export function forceBandFor(item: EquipmentView): BandForceBand | null {
  if (item.kind !== 'band') return null;
  const { stiffnessLbf, lambdaHi, lambdaLo, lengthIn } = item;
  if (stiffnessLbf == null || lambdaHi == null || lambdaLo == null || lengthIn == null) return null;
  return { stiffnessLbf, lambdaHi, lambdaLo, restLengthIn: lengthIn };
}

/**
 * Resolve a query's stack to modelled bands, refusing by name rather than
 * guessing: an unknown id, a non-band row, or a band with no published rating
 * each get their own sentence instead of a silently missing force.
 */
function resolveForceStack(
  db: Db,
  stack: ReadonlyArray<{ equipmentId: number; doubled: boolean }>,
): Array<{ item: EquipmentView; band: BandForceBand }> {
  const byId = new Map(listEquipment(db).map((row) => [row.id, row]));
  const resolved: Array<{ item: EquipmentView; band: BandForceBand }> = [];
  for (const entry of stack) {
    const item = byId.get(entry.equipmentId);
    if (item === undefined) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: `equipment ${entry.equipmentId} not found — pass an id from equipment.list`,
      });
    }
    if (item.kind !== 'band') {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `${item.label} is a ${item.kind}, not a band — a force read needs bands`,
      });
    }
    const band = forceBandFor(item);
    if (band === null) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message:
          `${item.label} has no force model: it carries no published rating (or no rest length) ` +
          'to calibrate C from, so there is no number to report — add the printed rating first',
      });
    }
    resolved.push({ item, band });
  }
  return resolved;
}

/** Two decimals: anything finer on a derived lbf is noise pretending to be precision. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** The honesty line that travels with every force number. */
function forceNote(bases: ReadonlySet<LambdaLoBasis | null>): string {
  const rigMeasured = bases.has('rig_geometry');
  const basis = rigMeasured
    ? 'λ_lo comes from measured rig geometry'
    : 'λ_lo 1.765 is the half-force ratio, not a rig measurement';
  return (
    `ESTIMATE — neo-Hookean v1 calibrated to the published Harambe rating at 3× rest; ` +
    `no manufacturer force curve exists. ${basis}. Imperial only: lbf and in·lbf.`
  );
}

/**
 * Force at a range of motion — the read Coach quotes a number from. A rep is a
 * length, not a ratio: the stroke's top is the band's calibrated ceiling
 * (or `topLambda`) and its bottom sits `romIn / restLengthIn` of λ earlier, so
 * a short ROM reads a higher bottom force than the chart's minimum.
 */
export function bandForceRead(db: Db, query: BandForceQuery): BandForceRead {
  const resolved = resolveForceStack(db, query.stack);
  const reps = query.reps ?? 1;
  const topLambda = query.topLambda;
  const bands: BandForceBandRead[] = [];
  const stack: ForceStackBand[] = [];
  const bases = new Set<LambdaLoBasis | null>();
  let stackBottom = 0;
  let stackTop = 0;
  for (const [index, entry] of resolved.entries()) {
    const doubled = query.stack[index]?.doubled ?? false;
    const copies = doubled ? 2 : 1;
    const { bottom, top } = strokeLambdas(entry.band, query.romIn, topLambda);
    const forceBottom = bandForceAt(entry.band, bottom) * copies;
    const forceTop = bandForceAt(entry.band, top) * copies;
    stackBottom += forceBottom;
    stackTop += forceTop;
    stack.push({ band: entry.band, doubled });
    bases.add(entry.item.lambdaLoBasis);
    bands.push({
      equipmentId: entry.item.id,
      label: entry.item.label,
      doubled,
      stiffnessLbf: round4(entry.band.stiffnessLbf),
      lambdaHi: entry.band.lambdaHi,
      lambdaLo: round4(entry.band.lambdaLo),
      lambdaLoBasis: entry.item.lambdaLoBasis,
      forceModel: entry.item.forceModel ?? BAND_FORCE_MODEL,
      lambdaBottom: round4(bottom),
      lambdaTop: round4(top),
      forceBottomLbf: round2(forceBottom),
      forceTopLbf: round2(forceTop),
      workPerSetInLbf: round2(
        setWork([{ band: entry.band, doubled }], query.romIn, reps, topLambda),
      ),
    });
  }
  const workPerSet = setWork(stack, query.romIn, reps, topLambda);
  return {
    forceModel: BAND_FORCE_MODEL,
    romIn: query.romIn,
    reps,
    bands,
    stackForceBottomLbf: round2(stackBottom),
    stackForceTopLbf: round2(stackTop),
    meanForceLbf: round2(meanForceLbf(stack, query.romIn, topLambda)),
    workPerSetInLbf: round2(setWork(stack, query.romIn, 1, topLambda)),
    workTotalInLbf: round2(workPerSet),
    estimated: true,
    note: forceNote(bases),
  };
}

/**
 * The equipment card's read: every row with its model fields and the modelled
 * band range ("est. 20–40 lbf"). Bands without a calibrated model report null
 * rather than a number — the gap is the honest answer.
 */
export function listEquipmentForce(db: Db): EquipmentForceView[] {
  return listEquipment(db).map((item) => {
    const band = forceBandFor(item);
    return {
      equipmentId: item.id,
      label: item.label,
      forceRangeLbf:
        band === null
          ? null
          : (() => {
              const range = stackRatedRangeLbf([{ band, doubled: false }]);
              return { minLbf: round2(range.minLbf), maxLbf: round2(range.maxLbf) };
            })(),
      stiffnessLbf: item.stiffnessLbf,
      lambdaHi: item.lambdaHi,
      lambdaLo: item.lambdaLo,
      lambdaLoBasis: item.lambdaLoBasis,
      forceModel: item.forceModel,
      notes: item.notes,
    };
  });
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
 * The equipment card's USED BY column: how many logged sets carried each
 * equipment row, across every logged set the owner has — the session tree plus
 * the pre-rebuild archive.
 *
 * Four rules, each one a bug this replaces:
 * - It reads what was logged, never the active plan. A prescribed stack is not
 *   usage, so a band that only appears in a plan's prescription counts zero.
 * - It walks every logged set, not the newest N: a lifetime count that silently
 *   clipped at the history page's limit would quietly understate a band.
 * - A set counts once, however many entries of its stack name the same row. One
 *   set's `workout_set_bands` rows and its `legacy_band_setup` JSON (§13) are the
 *   same set; the schema already refuses a repeated `equipmentId` on one stack,
 *   and this stays right if that ever loosens.
 * - A set that exists in both places counts once. A migrated session's sets are
 *   the `workout_logs` row it came from, so that row is not counted again —
 *   `legacy_log_id` is that link. Archive rows with no session are the
 *   pre-rebuild history and keep their counts.
 *
 * Abandoned sessions contribute nothing: a discarded session is not what the
 * owner did, which is the same rule every other tree read keeps. A `paused`
 * session's logged sets do count — those reps happened.
 *
 * Rows that no longer exist are not invented here — the card looks each id up.
 */
export function listEquipmentUsage(db: Db): EquipmentUsageView[] {
  const counts = new Map<number, number>();
  const countSet = (ids: ReadonlySet<number>): void => {
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  };

  // The session tree: one bucket per logged set, its band rows and its legacy
  // JSON merged so the two halves of one set can never count twice.
  const perSet = new Map<number, Set<number>>();
  const bucket = (setId: number): Set<number> => {
    const existing = perSet.get(setId);
    if (existing !== undefined) return existing;
    const fresh = new Set<number>();
    perSet.set(setId, fresh);
    return fresh;
  };
  const treeScope = `FROM workout_sets ws
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status <> 'abandoned'`;
  const bandRows = db.$client
    .prepare(
      `SELECT b.set_id AS set_id, b.equipment_id AS equipment_id
         FROM workout_set_bands b
         JOIN workout_sets ws ON ws.id = b.set_id
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status <> 'abandoned'`,
    )
    .all() as Array<{ set_id: number; equipment_id: number }>;
  for (const row of bandRows) bucket(row.set_id).add(row.equipment_id);
  const legacyRows = db.$client
    .prepare(
      `SELECT ws.id AS set_id, ws.legacy_band_setup AS legacy_band_setup
         ${treeScope} AND ws.legacy_band_setup IS NOT NULL`,
    )
    .all() as Array<{ set_id: number; legacy_band_setup: string }>;
  for (const row of legacyRows) {
    const ids = bucket(row.set_id);
    for (const entry of parseJsonColumn<Array<{ equipmentId: number }>>(
      row.legacy_band_setup,
      [],
    )) {
      if (typeof entry?.equipmentId === 'number') ids.add(entry.equipmentId);
    }
  }
  for (const ids of perSet.values()) countSet(ids);

  // The archive: only the rows no session was migrated from, so a migrated set
  // is counted once, by the tree.
  const rows = db.$client
    .prepare(
      `SELECT exercises FROM workout_logs
        WHERE id NOT IN (SELECT legacy_log_id FROM workout_sessions WHERE legacy_log_id IS NOT NULL)`,
    )
    .all() as Array<{ exercises: unknown }>;
  for (const row of rows) {
    for (const exercise of parseJsonColumn<LoggedExercise[]>(row.exercises, [])) {
      for (const set of exercise.sets ?? []) {
        const ids = new Set<number>();
        for (const band of set.equipment?.stack ?? []) {
          ids.add(band.equipmentId);
        }
        countSet(ids);
      }
    }
  }
  return [...counts.entries()]
    .map(([equipmentId, sets]) => ({ equipmentId, sets }))
    .sort((a, b) => a.equipmentId - b.equipmentId);
}
