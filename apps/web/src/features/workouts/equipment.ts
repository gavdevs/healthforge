// Equipment's model — _what do I own?_ (`docs/plans/workouts-rebuild.md` §5
// Equipment, §6, §9.3).
//
// One row per item the owner owns, and a form that adds one or corrects one. The
// numbers come from the reads that already exist and are never re-derived here:
// `equipment.list` is the row's identity and its published dimensions,
// `equipment.forceList` is the **modelled** range (the band-force card's own
// output, in lbf), and an item the model has not been calibrated for says
// `not rated` instead of printing a guess.
//
// The form is imperial, because the owner reads pounds-force and inches: entry
// converts to the stored newtons and millimetres exactly once, in `toPayload`.
// Validation is inline and per field — §6's rule is an inline field error, never
// a modal — and the messages are the copy register's, so they stay short.

import type {
  BandSpec,
  CreateEquipmentInput,
  EquipmentForceView,
  EquipmentKind,
  EquipmentView,
  UpdateEquipmentInput,
} from '@healthforge/shared/schemas';
import { formatNumber } from '@healthforge/shared/utils';

import { inchesToMm, lbfToNewtons, mmToInches, newtonsToLbf } from '../../lib/imperial';
import { copy, dimensions, intervalLbf, kindLabel } from './copy';

/** The kinds the owner may store, in the order the form offers them. */
export const EQUIPMENT_KINDS: readonly EquipmentKind[] = [
  'band',
  'free_weight',
  'platform',
  'machine',
  'bodyweight',
];

/** One row of the list: an item, its dimensions, and its modelled range. */
export interface EquipmentRow {
  readonly id: number;
  readonly label: string;
  readonly kind: EquipmentKind;
  /** the kind in the owner's words — the row's meta all the same */
  readonly kindWord: string;
  /** `41 in · 0.5 in thick`, or an em dash when no dimension was entered */
  readonly meta: string;
  /** `est. 20–40 lbf` when the model is calibrated, else `not rated` */
  readonly value: string;
  /** whether the model produced the value — the tag the row gets when it did not */
  readonly rated: boolean;
  /** the stored spec, for the form's own prefill */
  readonly item: EquipmentView;
}

/**
 * The list, joined on the force read by `equipmentId`. An item with no force row
 * at all is `not rated` rather than missing: the owner still owns it.
 */
export function equipmentRows(
  items: readonly EquipmentView[] | undefined,
  forces: readonly EquipmentForceView[] | undefined,
): EquipmentRow[] {
  if (items === undefined) return [];
  const model = new Map((forces ?? []).map((force) => [force.equipmentId, force]));
  return items.map((item) => {
    const force = model.get(item.id);
    const range = force?.forceRangeLbf ?? null;
    return {
      id: item.id,
      label: item.label,
      kind: item.kind,
      kindWord: kindLabel(item.kind),
      meta: dimensions(item.lengthIn, item.thicknessIn),
      value: range === null ? copy.equipmentNotRated : intervalLbf(range.minLbf, range.maxLbf),
      rated: range !== null,
      item,
    };
  });
}

/** The fields the form edits, in reading order. */
export type DraftField =
  | 'label'
  | 'forceRest'
  | 'forceStretched'
  | 'restLength'
  | 'stretchedLength';

/** A form in the owner's units. Numbers stay strings until the form validates them. */
export interface EquipmentDraft {
  /** the row being corrected; null when the form is adding one */
  readonly id: number | null;
  readonly label: string;
  readonly kind: EquipmentKind;
  /** rated force at rest, lbf */
  readonly forceRest: string;
  /** rated force at the stretch ceiling, lbf */
  readonly forceStretched: string;
  /** rest length, in */
  readonly restLength: string;
  /** stretched length, in */
  readonly stretchedLength: string;
}

/** A blank form — a band, because that is what the owner is adding. */
export function emptyDraft(): EquipmentDraft {
  return {
    id: null,
    label: '',
    kind: 'band',
    forceRest: '',
    forceStretched: '',
    restLength: '',
    stretchedLength: '',
  };
}

/** Trim a converted number to a short editable string: `38`, not `38.0000001`. */
function editValue(value: number, dp: number): string {
  return String(formatNumber(value, dp)).replace(/,/gu, '');
}

/**
 * The stored row back in the owner's units — the form opens on what is stored,
 * not on a fresh guess, which is what makes correcting a band a two-field edit.
 */
export function draftFor(item: EquipmentView): EquipmentDraft {
  const spec = item.bandSpec ?? null;
  return {
    id: item.id,
    label: item.label,
    kind: item.kind,
    forceRest: spec === null ? '' : editValue(newtonsToLbf(spec.minForceN), 1),
    forceStretched: spec === null ? '' : editValue(newtonsToLbf(spec.maxForceN), 1),
    restLength: spec === null ? '' : editValue(mmToInches(spec.restLengthMm), 2),
    stretchedLength: spec === null ? '' : editValue(mmToInches(spec.maxElongationMm), 2),
  };
}

/** What a submit produced: the payload, or the field errors that stopped it. */
export type DraftCheck =
  | { readonly ok: true; readonly payload: CreateEquipmentInput | UpdateEquipmentInput }
  | { readonly ok: false; readonly errors: Partial<Record<DraftField, string>> };

/** A positive number, or null — `0` and `''` are not measurements. */
function positiveNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

/**
 * The form's own contract: a label, and — for a band — a force spec in
 * newtons/millimetres. A band without a spec cannot be estimated, so the schema
 * refuses it; the form refuses it earlier and says which field is wrong.
 */
export function toPayload(draft: EquipmentDraft): DraftCheck {
  const errors: Partial<Record<DraftField, string>> = {};

  if (draft.label.trim() === '') errors.label = copy.equipmentLabelRequired;

  let bandSpec: BandSpec | null = null;
  if (draft.kind === 'band') {
    const rest = positiveNumber(draft.forceRest);
    const stretched = positiveNumber(draft.forceStretched);
    const restLength = positiveNumber(draft.restLength);
    const stretchedLength = positiveNumber(draft.stretchedLength);

    if (rest === null) errors.forceRest = copy.equipmentNumberRequired;
    if (stretched === null) errors.forceStretched = copy.equipmentNumberRequired;
    if (restLength === null) errors.restLength = copy.equipmentNumberRequired;
    if (stretchedLength === null) errors.stretchedLength = copy.equipmentNumberRequired;

    if (rest !== null && stretched !== null && stretched < rest) {
      errors.forceStretched = copy.equipmentForceOrder;
    }
    if (restLength !== null && stretchedLength !== null && stretchedLength <= restLength) {
      errors.stretchedLength = copy.equipmentLengthOrder;
    }

    if (
      rest !== null &&
      stretched !== null &&
      restLength !== null &&
      stretchedLength !== null &&
      errors.forceStretched === undefined &&
      errors.stretchedLength === undefined
    ) {
      // the one conversion: lbf and inches in, newtons and millimetres stored
      bandSpec = {
        minForceN: lbfToNewtons(rest),
        maxForceN: lbfToNewtons(stretched),
        restLengthMm: inchesToMm(restLength),
        maxElongationMm: inchesToMm(stretchedLength),
      };
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const label = draft.label.trim();
  if (draft.id === null) return { ok: true, payload: { label, kind: draft.kind, bandSpec } };
  return { ok: true, payload: { id: draft.id, label, kind: draft.kind, bandSpec } };
}
