// The set screen — `/workouts/session/$ref/set/$position` (§5.3, §12, §13).
//
// One question: *what load, how many reps?* Load kind first, because it changes
// everything below it; then the load itself — a band stack or a mass, never both —
// then reps, reserve, the estimate line, and a pinned Save.
//
// Three owner corrections are load-bearing here, and each one *removed* an input:
//
// - **§12** dropped the ROM and cadence controls. ROM still exists as data (the
//   force model integrates over the sweep) but it is remembered, not typed: the
//   last saved sweep for this movement, then this browser's memory of it, then the
//   model default — and the estimate line names which one it used, so no number is
//   ever silently invented.
// - **§13** hoisted the setup to the set. Doubled, orientation, spacers, platform
//   and rope loops are entered ONCE, in one Stack setup block above the band rows;
//   the band rows are identity only (which band, reorder, remove). Adding a second
//   band therefore adds one row and zero controls.
// - **§13** made attachments plural and ordered: a bar plus a door anchor is two
//   rows and reads as "bar + door anchor".
//
// A set is one kind of load and the UI never lets both be filled — that is the
// schema's rule (§8.3.1) enforced in the service, and the screen's own structure
// here: the mass field only exists in the mass branch, the stack only in the bands
// branch.
//
// States (§6): the form opens with last-used values; while the load is incomplete
// (bands chosen but none in the stack) Save is blocked with a line rather than an
// error; a field error is printed inline; a write that does not land says `unsent`
// and the form stays exactly as it is, with the body held in this browser so a
// reload can still send it (§8.4). No toast, no modal, nothing that disappears.

import type {
  EquipmentView,
  SetAttachment,
  WorkoutSessionTreeView,
} from '@healthforge/shared/schemas';
import { kgToLb, lbToKg } from '@healthforge/shared/utils';
import { Link, useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState } from 'react';

import { Icon } from '../../components/workouts/Icon';
import { trpc } from '../../lib/trpc';
import { copy, rangeOfMotion, romNote } from './copy';
import { estimateSet, estimateText } from './estimate';
import {
  chooseRom,
  readDeviceRom,
  readRigRom,
  romInches,
  savedRom,
  strokeLine,
  writeDeviceRom,
} from './rememberedRom';
import { beginRest } from './restTimer';
import { previousLoggedSet, setAtFlat } from './sessionAddress';
import { keepSet } from './sessionDrafts';

/** The load kinds of §5.3 — one, never both. */
type LoadKind = 'bands' | 'mass';

/** The attachment tokens of §13, in the order the drawer offers them. */
const ATTACHMENT_CHOICES: ReadonlyArray<SetAttachment> = [
  'bar',
  'handle',
  'plate',
  'foot',
  'door_anchor',
  'rope',
  'other',
];

/** A chosen attachment, before it is written. `label` is only read for `other`. */
interface ChosenAttachment {
  /** stable across renders, so the list never re-keys on an index */
  key: string;
  attachment: SetAttachment;
  label: string;
}

/** The first integer in a prescription string: `'8–12'` → 8. */
function firstNumber(text: string | null): number | null {
  if (text === null) return null;
  const match = /\d+/.exec(text);
  return match === null ? null : Number(match[0]);
}

/** `bar` → `bar`, `door_anchor` → `door anchor` — the vocabulary in the owner's words. */
function attachmentWords(token: SetAttachment): string {
  return token === 'door_anchor' ? 'door anchor' : token;
}

export interface SetScreenProps {
  readonly sessionRef: string;
  /** the flat set address from the route (§5.2's one-number address) */
  readonly position: number;
}

/**
 * The address, and the three things that can stop it: a read in flight, a read
 * that failed, or a position this session does not have. Each answers with a row
 * and nothing else — and, importantly, the form is **not mounted** until the rows
 * are here, so its state initialises from real values. A form mounted against a
 * loading read would open blank and then ignore the data that arrived.
 */
export function SetScreen({ sessionRef, position }: SetScreenProps): React.ReactElement {
  const session = trpc.workoutSessions.session.useQuery({ ref: sessionRef });
  const equipment = trpc.equipment.list.useQuery();
  const data = session.data ?? null;
  const slot = data === null ? null : setAtFlat(data, position);

  if (session.isLoading || equipment.isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <div className="tl-skeleton" />
        <div className="tl-skeleton" />
        <div className="tl-skeleton" />
      </div>
    );
  }

  if (session.isError || data === null || slot === null) {
    return (
      <button type="button" className="tl-row" onClick={() => void session.refetch()}>
        <Icon name="alert" />
        <span className="tl-label">{copy.sessionError}</span>
      </button>
    );
  }

  return (
    <SetForm
      sessionRef={sessionRef}
      position={position}
      data={data}
      slot={slot}
      equipmentRows={equipment.data ?? []}
    />
  );
}

interface SetFormProps {
  readonly sessionRef: string;
  readonly position: number;
  readonly data: WorkoutSessionTreeView;
  readonly slot: NonNullable<ReturnType<typeof setAtFlat>>;
  readonly equipmentRows: ReadonlyArray<EquipmentView>;
}

function SetForm({
  sessionRef,
  position,
  data,
  slot,
  equipmentRows,
}: SetFormProps): React.ReactElement {
  const navigate = useNavigate();
  const lastPerformance = trpc.workoutSessions.lastPerformance.useQuery(
    slot.exercise.exerciseId != null
      ? { exerciseId: slot.exercise.exerciseId }
      : { name: slot.exercise.name },
    { enabled: true },
  );
  const sendSet = trpc.workouts.sets.upsert.useMutation();

  const stored = slot.set;
  const exercise = slot.exercise;
  /**
   * What the form opens with (§6: "form with last-used values").
   *
   * A set that is already logged opens with its own row — that is an edit. A set
   * that is still `pending` has no load of its own, so it opens with the set
   * logged before it in the same slot: the same stack, the same routing, the same
   * attachments. That is what makes a session feel like one session rather than
   * eighteen forms, and it is why adding a second set never asks the owner to
   * re-enter a stack they just entered.
   */
  const seed = useMemo(
    () =>
      stored !== undefined && stored.state === 'logged'
        ? stored
        : (previousLoggedSet(data, position) ?? stored),
    [data, position, stored],
  );

  const initialized = useMemo(() => {
    const stack = (seed?.bands ?? []).map((band) => band.equipmentId);
    const kind: LoadKind = stack.length > 0 ? 'bands' : seed?.kg != null ? 'mass' : 'bands';
    return {
      kind,
      stack,
      doubled: seed?.setup.doubled ?? false,
      orientation:
        seed?.setup.orientation === 'shortways' ? ('shortways' as const) : ('longways' as const),
      spacers: seed?.setup.spacers ?? 0,
      platformId: seed?.setup.platformId ?? null,
      ropeLoops: seed?.setup.ropeLoops ?? 0,
      attachments: (seed?.attachments ?? []).map((row) => ({
        key: `kept-${row.position}`,
        attachment: row.attachment,
        label: row.label ?? '',
      })) as ChosenAttachment[],
      reps: seed?.reps ?? firstNumber(exercise?.targetReps ?? null) ?? 1,
      rir: seed?.rir ?? lastPerformance.data?.rir ?? null,
      rpe: seed?.rpe ?? lastPerformance.data?.rpe ?? null,
      massLb: seed?.kg != null && seed.kg > 0 ? Math.round(kgToLb(seed.kg) * 10) / 10 : null,
    };
    // one initialisation per session-set address: the form is the owner's while it is open
  }, [seed, exercise?.targetReps, lastPerformance.data?.rir, lastPerformance.data?.rpe]);

  const [kind, setKind] = useState<LoadKind>(initialized.kind);
  const [stack, setStack] = useState<number[]>(initialized.stack);
  const [doubled, setDoubled] = useState(initialized.doubled);
  const [orientation, setOrientation] = useState<'longways' | 'shortways'>(initialized.orientation);
  const [spacers, setSpacers] = useState(initialized.spacers);
  const [platformId, setPlatformId] = useState<number | null>(initialized.platformId);
  // carried, not asked for: the value the set already has survives an edit, and a
  // new set starts at zero (§5.3 draws four setup facts, §12 wants fewer inputs)
  const ropeLoops = initialized.ropeLoops;
  const [attachments, setAttachments] = useState<ChosenAttachment[]>(initialized.attachments);
  const [reps, setReps] = useState(initialized.reps);
  const [rir, setRir] = useState<number | null>(initialized.rir);
  const [rpe, setRpe] = useState<number | null>(initialized.rpe);
  const [massLb, setMassLb] = useState<number | null>(initialized.massLb);
  const [stackOpen, setStackOpen] = useState(false);
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  /** attachment keys for rows the owner adds: stable, and never an array index */
  const nextAttachmentKey = useRef(0);
  const [unsent, setUnsent] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  /**
   * The sweep this set will be estimated at, and where it came from (§12).
   *
   * A set that is already logged shows its own row and is never rewritten by a
   * later memory — re-opening a log is not an occasion to change history. A set
   * that is not goes through the chain of `rememberedRom`: the rig the form
   * currently describes (the previous logged set of this slot *is* that rig, and
   * this browser's rig memory covers earlier sessions), then the server's last set
   * for the movement, then this browser's movement-level memory, then the model
   * default. The rig is in the dependencies because changing the bands changes
   * which remembered stroke applies.
   */
  const exerciseName = exercise?.name ?? '';
  const editing = stored !== undefined && stored.state === 'logged';
  const rom = useMemo(
    () =>
      editing
        ? savedRom(stored?.romMm)
        : chooseRom(
            previousLoggedSet(data, position)?.romMm ?? readRigRom(exerciseName, stack, doubled),
            lastPerformance.data?.romMm,
            readDeviceRom(exerciseName),
          ),
    [
      editing,
      stored?.romMm,
      data,
      position,
      exerciseName,
      stack,
      doubled,
      lastPerformance.data?.romMm,
    ],
  );
  const romMm = rom.mm;
  const romBasis = romMm === null ? null : romNote(romMm, rom.source);
  const stroke = strokeLine(rom);

  const bands = equipmentRows.filter((row) => row.kind === 'band');
  const platforms = equipmentRows.filter((row) => row.kind === 'platform');
  const byId = new Map(equipmentRows.map((row) => [row.id, row] as const));

  const estimate = useMemo(
    () =>
      kind === 'bands' && romMm !== null
        ? estimateSet({ equipment: equipmentRows, stack, romMm, reps, doubled })
        : null,
    [kind, equipmentRows, stack, romMm, reps, doubled],
  );
  const estimateLine = estimate === null ? null : estimateText(estimate);
  const blocked = kind === 'bands' && stack.length === 0;

  const blockedCopy = blocked ? copy.setBlockedNoBand : null;

  const flat = slot.ref.flat;
  const target = slot.exercise.targetReps;

  /** Add a band to the stack: one row, and no control that the first band did not have. */
  const addBand = (equipmentId: number): void => {
    setStack((current) => (current.includes(equipmentId) ? current : [...current, equipmentId]));
    setStackOpen(false);
  };

  /** Move a band one place earlier — the whole reorder vocabulary a stack needs. */
  const moveUp = (equipmentId: number): void => {
    setStack((current) => {
      const index = current.indexOf(equipmentId);
      if (index <= 0) return current;
      const next = [...current];
      const above = next[index - 1] as number;
      next[index - 1] = equipmentId;
      next[index] = above;
      return next;
    });
  };

  const removeBand = (equipmentId: number): void => {
    setStack((current) => current.filter((id) => id !== equipmentId));
  };

  const save = async (): Promise<void> => {
    if (blocked) return;
    const otherWithoutLabel = attachments.some(
      (row) => row.attachment === 'other' && row.label.trim().length === 0,
    );
    if (otherWithoutLabel) {
      setFieldError(copy.setAttachmentOtherHint);
      return;
    }
    setFieldError(null);

    const payload = {
      exercise: {
        position: slot.exercise.position,
        name: slot.exercise.name,
        exerciseId: slot.exercise.exerciseId,
        targetSets: slot.exercise.targetSets,
        targetReps: slot.exercise.targetReps,
        targetLoad: slot.exercise.targetLoad,
        targetRpe: slot.exercise.targetRpe,
        notes: slot.exercise.notes,
      },
      position: slot.set.position,
      state: 'logged' as const,
      reps,
      kg: kind === 'mass' ? lbToKg(massLb ?? 0) : null,
      rir,
      rpe,
      // the remembered sweep is sent explicitly, so the stored snapshot is the one
      // the line above it printed and a later model change cannot rewrite history
      romMm: kind === 'bands' ? romMm : null,
      setup: {
        doubled,
        orientation: kind === 'bands' ? orientation : null,
        spacers: kind === 'bands' ? spacers : null,
        platformId: kind === 'bands' ? platformId : null,
        ropeLoops: kind === 'bands' ? ropeLoops : null,
      },
      bands: kind === 'bands' ? stack.map((equipmentId) => ({ equipmentId })) : [],
      attachments: attachments.map((row) => ({
        attachment: row.attachment,
        equipmentId: null,
        label: row.attachment === 'other' ? row.label.trim() : null,
      })),
    };

    try {
      await sendSet.mutateAsync({ ref: sessionRef, ...payload });
      // only now does the browser remember the sweep, and only now does the rest
      // begin: neither is a fact until the server has the set. The sweep is
      // remembered under this rig as well as this movement (§12), so the next set
      // of another setup does not inherit it.
      if (kind === 'bands' && romMm !== null) {
        writeDeviceRom(slot.exercise.name, romMm, { stack, doubled });
      }
      // the rest names the set after this one; if there is none, the session
      // screen finds no row for it and simply does not draw the block
      beginRest(sessionRef, flat + 1);
      void navigate({ to: '/workouts/session/$ref', params: { ref: sessionRef } });
    } catch {
      // held in this browser, in order, and shown as `unsent` on the button that
      // tried — never a toast, never a silent failure (§5.2, §6)
      keepSet(sessionRef, { flat, payload, at: Date.now() });
      setUnsent(true);
    }
  };

  return (
    <div className="flex flex-col">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <Link
          to="/workouts/session/$ref"
          params={{ ref: sessionRef }}
          className="tl-t13"
          aria-label={`back to ${data.title}`}
        >
          ‹ {data.title} · set {flat + 1}
        </Link>
        <h1 className="tl-t19">{slot.exercise.name}</h1>
        {target === null ? null : <p className="tl-meta">target {target}</p>}
      </header>

      {/* ── load kind ─────────────────────────────────────────────────────── */}
      <h2 className="tl-heading">{copy.setLoadHeading}</h2>
      <div className="tl-row">
        <Icon name="band" />
        <span className="tl-label">{copy.setKindHeading}</span>
        <button
          type="button"
          className="tl-field"
          aria-pressed={kind === 'bands'}
          onClick={() => setKind('bands')}
        >
          {copy.setLoadBands}
        </button>
        <button
          type="button"
          className="tl-field"
          aria-pressed={kind === 'mass'}
          onClick={() => setKind('mass')}
        >
          {copy.setLoadMass}
        </button>
      </div>

      {kind === 'mass' ? (
        <div className="tl-row">
          <Icon name="plate" />
          <span className="tl-label">{copy.setLoadMass}</span>
          <input
            className="tl-field tl-value"
            type="number"
            inputMode="decimal"
            min={0}
            step={2.5}
            value={massLb === null ? '' : String(massLb)}
            aria-label={`${copy.setLoadMass} in lb`}
            onChange={(event) => {
              const raw = event.target.value.trim();
              setMassLb(raw === '' ? null : Math.max(0, Number(raw)));
            }}
          />
          <span className="tl-meta">lb</span>
          <span className="tl-meta">{copy.setMassBodyweightNote}</span>
        </div>
      ) : null}

      {kind === 'bands' ? (
        <>
          {/* ── the stack setup: once per set (§13), above the band rows ───── */}
          <h2 className="tl-heading">{copy.setStackSetupHeading}</h2>
          <div className="tl-row">
            <Icon name="band" />
            <span className="tl-label">{copy.setCopiesHeading}</span>
            <button
              type="button"
              className="tl-field"
              aria-pressed={!doubled}
              onClick={() => setDoubled(false)}
            >
              {copy.setSingle}
            </button>
            <button
              type="button"
              className="tl-field"
              aria-pressed={doubled}
              onClick={() => setDoubled(true)}
            >
              {copy.setDoubled}
            </button>
          </div>
          <div className="tl-row">
            <Icon name="band" />
            <span className="tl-label">{copy.setOrientationHeading}</span>
            <button
              type="button"
              className="tl-field"
              aria-pressed={orientation === 'longways'}
              onClick={() => setOrientation('longways')}
            >
              {copy.setOrientationLongways}
            </button>
            <button
              type="button"
              className="tl-field"
              aria-pressed={orientation === 'shortways'}
              onClick={() => setOrientation('shortways')}
            >
              {copy.setOrientationShortways}
            </button>
          </div>
          <div className="tl-row">
            <Icon name="band" />
            <span className="tl-label">{copy.setSpacersHeading}</span>
            <button
              type="button"
              className="tl-step"
              aria-label="one spacer fewer"
              onClick={() => setSpacers((value) => Math.max(0, value - 1))}
            >
              −
            </button>
            <span className="tl-value">{spacers}</span>
            <button
              type="button"
              className="tl-step"
              aria-label="one spacer more"
              onClick={() => setSpacers((value) => Math.min(8, value + 1))}
            >
              +
            </button>
          </div>
          {platforms.length === 0 ? null : (
            <div className="tl-row" data-field="wide">
              <Icon name="plate" />
              <span className="tl-label">{copy.setPlatformHeading}</span>
              <select
                className="tl-field"
                aria-label={copy.setPlatformHeading}
                value={platformId === null ? '' : String(platformId)}
                onChange={(event) =>
                  setPlatformId(event.target.value === '' ? null : Number(event.target.value))
                }
              >
                <option value="">—</option>
                {platforms.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {/* Rope loops are carried on the set (§13's column) but not asked for:
              §5.3 draws four setup facts, the owner's correction asked for fewer
              inputs, and a value that is already stored survives an edit here. */}
          {ropeLoops === 0 ? null : (
            <div className="tl-row">
              <Icon name="rope" />
              <span className="tl-label">{copy.setRopeLoopsHeading}</span>
              <span className="tl-value">{ropeLoops}</span>
            </div>
          )}

          {/* ── the stack: identity only — which band, reorder, remove ──────── */}
          <h2 className="tl-heading">{copy.setBandsHeading}</h2>
          {stack.map((equipmentId, index) => (
            <div className="tl-row" key={equipmentId}>
              <Icon name="band" />
              <span className="tl-label">
                {byId.get(equipmentId)?.label ?? `equipment ${equipmentId}`}
              </span>
              {index === 0 ? null : (
                <button
                  type="button"
                  className="tl-t13"
                  aria-label={`${copy.setMoveUp} ${byId.get(equipmentId)?.label ?? ''}`}
                  onClick={() => moveUp(equipmentId)}
                >
                  {copy.setMoveUp}
                </button>
              )}
              <button
                type="button"
                className="tl-t13"
                aria-label={`${copy.setRemove} ${byId.get(equipmentId)?.label ?? ''}`}
                onClick={() => removeBand(equipmentId)}
              >
                {copy.setRemove}
              </button>
            </div>
          ))}
          <div className="tl-row">
            <Icon name="band" />
            <span className="tl-label">
              <button
                type="button"
                className="tl-t15"
                aria-expanded={stackOpen}
                onClick={() => setStackOpen((open) => !open)}
              >
                {copy.setBandAdd}
              </button>
            </span>
            <span className="tl-meta">
              {stack.length}/{bands.length}
            </span>
          </div>
          {stackOpen
            ? bands
                .filter((row) => !stack.includes(row.id))
                .map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className="tl-row"
                    onClick={() => addBand(row.id)}
                  >
                    <Icon name="band" />
                    <span className="tl-label">{row.label}</span>
                  </button>
                ))
            : null}

          {/* ── attachments: an ordered list, a bar + door anchor is two ────── */}
          <h2 className="tl-heading">{copy.setAttachmentHeading}</h2>
          {attachments.map((row, index) => (
            <div className="tl-row" key={row.key}>
              <Icon name="rope" />
              <span className="tl-label">
                {row.attachment === 'other' && row.label.trim() !== ''
                  ? row.label
                  : attachmentWords(row.attachment)}
              </span>
              {row.attachment === 'other' ? (
                <input
                  className="tl-field"
                  type="text"
                  value={row.label}
                  aria-label={copy.setAttachmentOtherHint}
                  placeholder={copy.setAttachmentOtherHint}
                  onChange={(event) =>
                    setAttachments((current) =>
                      current.map((entry, at) =>
                        at === index ? { ...entry, label: event.target.value } : entry,
                      ),
                    )
                  }
                />
              ) : null}
              <button
                type="button"
                className="tl-t13"
                aria-label={`${copy.setRemove} ${attachmentWords(row.attachment)}`}
                onClick={() =>
                  setAttachments((current) => current.filter((_entry, at) => at !== index))
                }
              >
                {copy.setRemove}
              </button>
            </div>
          ))}
          <div className="tl-row">
            <Icon name="rope" />
            <span className="tl-label">
              <button
                type="button"
                className="tl-t15"
                aria-expanded={attachmentOpen}
                onClick={() => setAttachmentOpen((open) => !open)}
              >
                {copy.setAttachmentAdd}
              </button>
            </span>
            <span className="tl-meta">{attachments.length}</span>
          </div>
          {attachmentOpen
            ? ATTACHMENT_CHOICES.map((token) => (
                <button
                  key={token}
                  type="button"
                  className="tl-row"
                  onClick={() => {
                    setAttachments((current) => [
                      ...current,
                      { key: `new-${nextAttachmentKey.current++}`, attachment: token, label: '' },
                    ]);
                    setAttachmentOpen(false);
                  }}
                >
                  <Icon name="rope" />
                  <span className="tl-label">{attachmentWords(token)}</span>
                </button>
              ))
            : null}
        </>
      ) : null}

      {/* ── the remembered sweep: a fact, not an input (§12) ──────────────── */}
      {kind === 'bands' ? (
        <div className="tl-row">
          <Icon name="timer" />
          <span className="tl-label">{copy.setRangeHeading}</span>
          <span className="tl-value">{romMm === null ? '—' : rangeOfMotion(romInches(romMm))}</span>
          {romBasis === null ? null : <span className="tl-meta">{romBasis}</span>}
        </div>
      ) : null}

      {/* ── reps, reserve, effort ────────────────────────────────────────── */}
      <div className="tl-row">
        <Icon name="check" />
        <span className="tl-label">{copy.setRepsHeading}</span>
        <button
          type="button"
          className="tl-step"
          aria-label="one rep fewer"
          onClick={() => setReps((value) => Math.max(0, value - 1))}
        >
          −
        </button>
        <span className="tl-value">{reps}</span>
        <button
          type="button"
          className="tl-step"
          aria-label="one rep more"
          onClick={() => setReps((value) => Math.min(500, value + 1))}
        >
          +
        </button>
      </div>
      <div className="tl-row">
        <Icon name="alert" />
        <span className="tl-label">{copy.setReserveHeading}</span>
        <button
          type="button"
          className="tl-step"
          aria-label="one rep in reserve fewer"
          onClick={() => setRir((value) => Math.max(0, (value ?? 0) - 1))}
        >
          −
        </button>
        <span className="tl-value">{rir === null ? '—' : rir}</span>
        <button
          type="button"
          className="tl-step"
          aria-label="one rep in reserve more"
          onClick={() => setRir((value) => Math.min(10, (value ?? -1) + 1))}
        >
          +
        </button>
        <span className="tl-meta">{copy.setReserveNote}</span>
      </div>
      <div className="tl-row">
        <Icon name="session" />
        <span className="tl-label">{copy.setRpeHeading}</span>
        <button
          type="button"
          className="tl-step"
          aria-label="lower the effort"
          onClick={() => setRpe((value) => Math.max(0, (value ?? 0) - 1))}
        >
          −
        </button>
        <span className="tl-value">{rpe === null ? '—' : rpe}</span>
        <button
          type="button"
          className="tl-step"
          aria-label="raise the effort"
          onClick={() => setRpe((value) => Math.min(10, (value ?? -1) + 1))}
        >
          +
        </button>
      </div>

      {/* ── the estimate line: three states, all honest (§5.3) ───────────── */}
      <div className="tl-rule" />
      {estimateLine === null ? null : (
        <div className="tl-row" data-estimate={estimate?.basis}>
          <Icon name="band" />
          <span className="tl-label">{copy.setEstimateHeading}</span>
          <span className="tl-value">{estimateLine}</span>
        </div>
      )}
      {estimate?.basis === 'complete' && stroke !== null ? (
        <p className="tl-t13">{stroke}</p>
      ) : null}
      {blockedCopy === null ? null : <p className="tl-t13">{blockedCopy}</p>}
      {fieldError === null ? null : <p className="tl-t13">{fieldError}</p>}
      {unsent ? <p className="tl-t13">{copy.setUnsent}</p> : null}

      {/* ── the one action, pinned (§5.3) ────────────────────────────────── */}
      <div className="tl-pin">
        {unsent ? (
          <button
            type="button"
            className="tl-field tl-t13"
            onClick={() => {
              setUnsent(false);
              void save();
            }}
          >
            {copy.sessionNotSaved}
          </button>
        ) : null}
        <button
          type="button"
          className="tl-field"
          disabled={blocked || sendSet.isPending}
          aria-label={`${copy.setSave} — set ${flat + 1}`}
          onClick={() => void save()}
        >
          {unsent ? copy.setUnsent : copy.setSave}
        </button>
      </div>
    </div>
  );
}
