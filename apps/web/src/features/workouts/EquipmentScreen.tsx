// /workouts/equipment — _what do I own?_ (`docs/plans/workouts-rebuild.md` §5
// Equipment, §6 states, §9.3 units).
//
// One row per item, and a form that adds one or corrects the one the owner
// picked. The row's value is the model's own range — `est. 20–40 lbf` — or
// `not rated` when the band-force card has not calibrated that row; the screen
// never derives a curve of its own.
//
// The form is imperial, because the owner's tape reads inches and his bands are
// rated in pounds-force; `toPayload` is the single place those become the stored
// newtons and millimetres. Saving re-reads both list reads, so the row it just
// changed is the row the table shows — no optimistic number, no stale range.

import type {
  CreateEquipmentInput,
  EquipmentKind,
  UpdateEquipmentInput,
} from '@healthforge/shared/schemas';
import { useRef, useState } from 'react';

import { Icon, type IconName } from '../../components/workouts/Icon';
import { trpc } from '../../lib/trpc';
import { copy, kindLabel } from './copy';
import {
  type DraftField,
  draftFor,
  EQUIPMENT_KINDS,
  type EquipmentDraft,
  emptyDraft,
  equipmentRows,
  toPayload,
} from './equipment';
import { ErrorRow, PageHead, SectionHeading, SkeletonRows, staleLine } from './states';

/** /workouts/equipment — the owner's kit, and the form that keeps it true. */
export function EquipmentScreen(): React.ReactElement {
  const items = trpc.equipment.list.useQuery();
  const forces = trpc.equipment.forceList.useQuery();
  const create = trpc.equipment.create.useMutation();
  const update = trpc.equipment.update.useMutation();

  const [draft, setDraft] = useState<EquipmentDraft>(emptyDraft);
  const labelRef = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<Partial<Record<DraftField, string>>>({});
  const [saveFailed, setSaveFailed] = useState(false);

  const rows = equipmentRows(items.data, forces.data);
  const stale =
    staleLine(items.isError, items.dataUpdatedAt) ??
    staleLine(forces.isError, forces.dataUpdatedAt);
  const failed = items.isError && items.data === undefined;

  const save = (): void => {
    const check = toPayload(draft);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setSaveFailed(false);
    const onSuccess = (): void => {
      setDraft(emptyDraft());
      void items.refetch();
      void forces.refetch();
    };
    const onError = (): void => setSaveFailed(true);
    if (draft.id === null) {
      create.mutate(check.payload as CreateEquipmentInput, { onSuccess, onError });
    } else {
      update.mutate(check.payload as UpdateEquipmentInput, { onSuccess, onError });
    }
  };

  return (
    <div>
      <PageHead title={copy.equipmentHeading} aside={stale} />

      {failed ? (
        <ErrorRow
          text={copy.equipmentLoadError}
          onRetry={() => {
            void items.refetch();
            void forces.refetch();
          }}
        />
      ) : items.isPending ? (
        <SkeletonRows count={3} />
      ) : rows.length === 0 ? (
        <>
          <p className="tl-statement">{copy.equipmentEmpty}</p>
          <div className="tl-actions">
            <button
              type="button"
              className="tl-btn"
              data-primary="true"
              onClick={() => labelRef.current?.focus()}
            >
              {copy.equipmentAddBand}
            </button>
          </div>
        </>
      ) : (
        <ul className="tl-list">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className="tl-row"
                aria-pressed={draft.id === row.id}
                onClick={() => {
                  setDraft(draftFor(row.item));
                  setErrors({});
                  setSaveFailed(false);
                }}
              >
                <Icon name={kindIcon(row.kind)} />
                <span className="tl-label">
                  {row.label}
                  {row.rated ? null : <span className="tl-tag">{copy.equipmentNotRated}</span>}
                </span>
                <span className="tl-meta">{row.meta}</span>
                <span className="tl-value">{row.value}</span>
                <Icon name="chevron" className="tl-chevron" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <SectionHeading id="form-heading">{copy.equipmentFormHeading}</SectionHeading>
      <form
        className="tl-form"
        aria-labelledby="form-heading"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <Field id="equipment-label" label={copy.equipmentFieldLabel} error={errors.label}>
          <input
            id="equipment-label"
            ref={labelRef}
            className="tl-input"
            name="label"
            value={draft.label}
            onChange={(event) => setDraft({ ...draft, label: event.target.value })}
          />
        </Field>

        <Field id="equipment-kind" label={copy.equipmentFieldKind}>
          <select
            id="equipment-kind"
            className="tl-input"
            name="kind"
            value={draft.kind}
            onChange={(event) =>
              setDraft({ ...draft, kind: event.target.value as EquipmentDraft['kind'] })
            }
          >
            {EQUIPMENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {kindLabel(kind)}
              </option>
            ))}
          </select>
        </Field>

        {draft.kind === 'band' ? (
          <>
            <Field
              id="equipment-forceRest"
              label={copy.equipmentFieldForceRest}
              error={errors.forceRest}
            >
              <input
                id="equipment-forceRest"
                className="tl-input"
                name="forceRest"
                inputMode="decimal"
                placeholder={copy.equipmentNotEntered}
                value={draft.forceRest}
                onChange={(event) => setDraft({ ...draft, forceRest: event.target.value })}
              />
            </Field>
            <Field
              id="equipment-forceStretched"
              label={copy.equipmentFieldForceStretched}
              error={errors.forceStretched}
            >
              <input
                id="equipment-forceStretched"
                className="tl-input"
                name="forceStretched"
                inputMode="decimal"
                placeholder={copy.equipmentNotEntered}
                value={draft.forceStretched}
                onChange={(event) => setDraft({ ...draft, forceStretched: event.target.value })}
              />
            </Field>
            <Field
              id="equipment-restLength"
              label={copy.equipmentFieldRestLength}
              error={errors.restLength}
            >
              <input
                id="equipment-restLength"
                className="tl-input"
                name="restLength"
                inputMode="decimal"
                placeholder={copy.equipmentNotEntered}
                value={draft.restLength}
                onChange={(event) => setDraft({ ...draft, restLength: event.target.value })}
              />
            </Field>
            <Field
              id="equipment-stretchedLength"
              label={copy.equipmentFieldStretchedLength}
              error={errors.stretchedLength}
            >
              <input
                id="equipment-stretchedLength"
                className="tl-input"
                name="stretchedLength"
                inputMode="decimal"
                placeholder={copy.equipmentNotEntered}
                value={draft.stretchedLength}
                onChange={(event) => setDraft({ ...draft, stretchedLength: event.target.value })}
              />
            </Field>
          </>
        ) : null}

        <div className="tl-actions">
          <button type="submit" className="tl-btn" data-primary="true">
            {copy.equipmentSave}
          </button>
          {draft.id === null ? null : (
            <button
              type="button"
              className="tl-btn"
              onClick={() => {
                setDraft(emptyDraft());
                setErrors({});
                setSaveFailed(false);
              }}
            >
              {copy.equipmentCancel}
            </button>
          )}
        </div>

        {saveFailed ? (
          <p className="tl-field-error" role="alert">
            {copy.equipmentError}
          </p>
        ) : null}
      </form>
    </div>
  );
}

/** The glyph a kind gets — Appendix B's set, never an inline path (§4.2). */
export function kindIcon(kind: EquipmentKind): IconName {
  switch (kind) {
    case 'band':
      return 'band';
    case 'platform':
      return 'plate';
    case 'free_weight':
    case 'machine':
    case 'bodyweight':
      return 'gear';
  }
}

/** One form field: its label, its control, and its own error line — never a modal. */
function Field({
  id,
  label,
  error,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly error?: string | undefined;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="tl-form-row">
      <label className="tl-label" htmlFor={id}>
        {label}
      </label>
      {children}
      {error === undefined ? null : (
        <span className="tl-field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
