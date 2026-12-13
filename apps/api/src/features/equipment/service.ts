// Equipment service (P18): user-authored equipment rows — bands carry a
// force spec, everything else is a label+kind. No bundled catalog, no
// settings: the owner types the numbers off the band's printed labeling
// (or measures with a luggage scale), and every band surface renders them
// as estimates. Edits never rewrite logged history — set snapshots are
// computed at log time in the workouts service, by design.

import type {
  CreateEquipmentInput,
  EquipmentView,
  UpdateEquipmentInput,
} from '@healthforge/shared/schemas';
import type { StackBand } from '@healthforge/shared/utils';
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
    workingLoadLbf: row.working_load_lbf,
    routing: row.routing,
    handling: row.handling,
    notes: row.notes,
    createdAt: asMs(row.created_at),
    updatedAt: asMs(row.updated_at),
  };
}

/**
 * Every equipment row, picker order (P18): bands by minForceN ascending,
 * then label; non-bands after bands, by label. The spec's example — the
 * "light band (2.5 kg)" lists before the "heavy band (15 kg)".
 *
 * A seeded band has no measured force spec yet (a published rating is not a
 * curve point), so it has no min-force sort key. It orders by its published
 * rating instead: still "light before heavy" in the picker, without pretending
 * the label is a force value — the ordering is the only thing the rating is
 * used for, and no volume is ever computed from it.
 */
export function listEquipment(db: Db): EquipmentView[] {
  const rows = db.$client.prepare('SELECT * FROM equipment').all() as EquipmentRow[];
  const sortForce = (item: EquipmentView): number =>
    item.bandSpec?.minForceN ?? item.ratedLbfMin ?? Number.POSITIVE_INFINITY;
  return rows.map(rowToView).sort(
    (a, b) =>
      // bands first, by the force that starts the rep, then label (spec);
      // a band with neither a spec nor a rating has nothing to sort by
      (a.kind === 'band' ? 0 : 1) - (b.kind === 'band' ? 0 : 1) ||
      sortForce(a) - sortForce(b) ||
      a.label.localeCompare(b.label),
  );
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
