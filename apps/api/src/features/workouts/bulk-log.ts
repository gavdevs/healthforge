// The MCP bulk log — `log_workout` on the 0017/0018 tables
// (docs/plans/workouts-rebuild.md §8.6, tasks 6.1, 6.3).
//
// This is NOT a second write path. It is the orchestration of the one write path
// the web logger and the phone already use:
//
//     openSession(ref)  →  upsertSet(ref, exercise, position) × n  →  closeSession(ref, version)
//
// so a session logged by the coach is the same kind of row a session logged on
// the phone is, with the same positions, the same force snapshot and the same
// one-kind-of-load fence. `workout_logs` is not written by this module at all;
// it stays the migrated archive (§8.5).
//
// Four properties, each with a test in `apps/api/src/mcp/mcp.test.ts` (the
// "workout sessions over MCP" block):
//
//   • DRY_RUN WRITES NOTHING. The preview maps the payload exactly as the write
//     would, reports the session a real write would correct (`wouldReplace`),
//     the refusal a real write would raise (`refused`), whether `confirm: true`
//     is needed, and the comparable readback for each set — and leaves every
//     table byte-identical (proved by counting rows and comparing `updated_at`).
//   • CONFIRM WRITES ONCE. The ref is the identity: a planned slot derives
//     `mcp:<plan>:<week>:<session>`, a caller may mint its own, and a free
//     session gets a minted one. A repeat of the same call finds the stored
//     session and either recognises itself (identical payload → no writes at
//     all, the stored session is returned) or refuses — it can never add a
//     second session or a second set row.
//   • AN OCCUPIED SLOT IS REFUSED. If another session holds the plan slot (the
//     owner is mid-session on the phone, or a legacy row was migrated into it),
//     the call is refused by name. There is no whole-session replace anywhere in
//     the rebuild, so a bulk log cannot be that replace.
//   • THE ECHO IS THE NEW SHAPE. The response is W3's session tree: one setup
//     object per set, attachments as an ordered list, bands as identity, the
//     force interval with its basis, and the words for the rig — "bar + door
//     anchor".

import { randomUUID } from 'node:crypto';

import {
  bulkLogRefForFreeSession,
  bulkLogRefForSlot,
  type McpLoggedExercise,
  type McpLoggedSet,
  type McpLogWorkoutInput,
  type SetUpsertInput,
  SetUpsertInputSchema,
  type WorkoutSessionTreeView,
  type WorkoutSetView,
} from '@healthforge/shared/schemas';
import { TRPCError } from '@trpc/server';

import type { Db } from '../../db/client';
import {
  comparableSetsFromSessions,
  signatureDifferences,
  signatureFromInput,
  signatureFromView,
  type WorkoutComparableAnswer,
} from './comparables';
import { requirePlannedSession } from './service';
import { sessionByRef } from './session-reads';
import { closeSession, findSessionBySlot, openSession, upsertSet } from './sessions';

/** The planned slot a bulk log fulfils — all three, or null. */
export interface BulkLogSlot {
  planId: number;
  weekIndex: number;
  sessionIndex: number;
}

/** One set of the call, resolved to the write the service will take. */
interface MappedSet {
  exercisePosition: number;
  exerciseName: string;
  exerciseId: number | null;
  position: number;
  set: McpLoggedSet;
  /** the service input, re-parsed through the shared fence */
  input: Omit<SetUpsertInput, 'ref'>;
}

interface MappedExercise {
  position: number;
  name: string;
  exerciseId: number | null;
  sets: MappedSet[];
}

export function bulkLogSlotOf(input: McpLogWorkoutInput): BulkLogSlot | null {
  if (input.planId == null || input.weekIndex == null || input.sessionIndex == null) return null;
  return { planId: input.planId, weekIndex: input.weekIndex, sessionIndex: input.sessionIndex };
}

/**
 * The ref this call writes. A caller-minted ref wins (that is the idempotency
 * key); a planned slot derives one, so even a coach that mints nothing cannot
 * double-log a slot; a free session gets a minted ref, which is why a repeated
 * free call without a ref is a second session — stated, not hidden.
 */
export function bulkLogRefOf(input: McpLogWorkoutInput): { ref: string; minted: boolean } {
  if (input.sessionRef !== undefined) return { ref: input.sessionRef, minted: false };
  const slot = bulkLogSlotOf(input);
  if (slot !== null) {
    return { ref: bulkLogRefForSlot(slot.planId, slot.weekIndex, slot.sessionIndex), minted: true };
  }
  return { ref: bulkLogRefForFreeSession(input.date, randomUUID().slice(0, 8)), minted: true };
}

/** The payload mapped to service inputs, with the shared fence applied per set. */
function mapExercises(input: McpLogWorkoutInput, ref: string): MappedExercise[] {
  return input.exercises.map((exercise: McpLoggedExercise, exerciseArrayIndex) => {
    const exercisePosition = exercise.exerciseIndex ?? exerciseArrayIndex;
    const sets = exercise.sets.map((set, setArrayIndex) => {
      const position = set.setIndex ?? setArrayIndex;
      const parsed = SetUpsertInputSchema.parse({
        ref,
        exercise: {
          position: exercisePosition,
          name: exercise.name,
          exerciseId: exercise.exerciseId ?? null,
          // the call records these sets: the slot's prescription is its size
          targetSets: exercise.sets.length,
        },
        position,
        state: 'logged',
        reps: set.reps,
        kg: set.kg ?? null,
        rir: set.rir ?? null,
        rpe: set.rpe ?? null,
        cadence: set.cadence ?? null,
        romMm: set.romMm ?? null,
        ...(set.setup === undefined ? {} : { setup: set.setup }),
        ...(set.bands === undefined ? {} : { bands: set.bands }),
        ...(set.attachments === undefined ? {} : { attachments: set.attachments }),
      }) satisfies SetUpsertInput;
      const { ref: _ref, ...withoutRef } = parsed;
      return {
        exercisePosition,
        exerciseName: exercise.name,
        exerciseId: exercise.exerciseId ?? null,
        position,
        set,
        input: withoutRef,
      } satisfies MappedSet;
    });
    return {
      position: exercisePosition,
      name: exercise.name,
      exerciseId: exercise.exerciseId ?? null,
      sets,
    } satisfies MappedExercise;
  });
}

/** Every set of the call, in write order. */
function flatSets(exercises: ReadonlyArray<MappedExercise>): MappedSet[] {
  return exercises.flatMap((exercise) => exercise.sets);
}

function loggedSetCount(view: WorkoutSetView): boolean {
  return view.state === 'logged';
}

function sessionLoggedSets(view: { exercises: Array<{ sets: WorkoutSetView[] }> }): number {
  return view.exercises.reduce(
    (total, exercise) => total + exercise.sets.filter(loggedSetCount).length,
    0,
  );
}

/** The equipment labels the preview needs to name a stack in words. */
function equipmentLabels(db: Db): Map<number, string> {
  const rows = db.$client.prepare('SELECT id, label FROM equipment').all() as Array<{
    id: number;
    label: string;
  }>;
  return new Map(rows.map((row) => [row.id, row.label]));
}

function wordsOf(
  bands: ReadonlyArray<{ equipmentId: number }> | undefined,
  attachments: ReadonlyArray<{ attachment: string; label?: string | null | undefined }> | undefined,
  doubled: boolean,
  labels: ReadonlyMap<number, string>,
): { bandSummary: string | null; attachmentSummary: string | null } {
  const stack = bands ?? [];
  const bandSummary =
    stack.length === 0
      ? null
      : `${stack.map((band) => labels.get(band.equipmentId) ?? `equipment ${band.equipmentId}`).join(' + ')} ${
          doubled ? 'doubled' : 'single'
        }`;
  const list = attachments ?? [];
  const attachmentSummary =
    list.length === 0
      ? null
      : list
          .map((row) =>
            row.attachment === 'other' ? (row.label ?? 'other') : row.attachment.replace(/_/g, ' '),
          )
          .join(' + ');
  return { bandSummary, attachmentSummary };
}

// ---- the preview -----------------------------------------------------------

export interface BulkLogPreviewSet {
  position: number;
  reps: number | null;
  kg: number | null;
  rir: number | null;
  rpe: number | null;
  romMm: number | null;
  setup: MappedSet['input']['setup'] | null;
  bands: Array<{ equipmentId: number; label: string | null }>;
  attachments: NonNullable<MappedSet['input']['attachments']>;
  bandSummary: string | null;
  attachmentSummary: string | null;
  comparable: WorkoutComparableAnswer;
}

export interface BulkLogPreviewExercise {
  position: number;
  name: string;
  exerciseId: number | null;
  sets: BulkLogPreviewSet[];
}

export interface BulkLogPreview {
  dryRun: true;
  ref: string;
  refMinted: boolean;
  wouldWrite: {
    ref: string;
    date: string;
    title: string;
    plan: BulkLogSlot | null;
    durationMin: number | null;
    feltRpe: number | null;
    exercises: BulkLogPreviewExercise[];
  };
  /** the session this call would correct, or null on a first write */
  wouldReplace: {
    ref: string;
    status: string;
    date: string;
    title: string;
    version: number;
    setsLogged: number;
  } | null;
  /** `confirm: true` is required for a real write — omitted or false writes nothing */
  needsConfirm: boolean;
  /** the refusal a real write would raise even with confirm: true — null when it would write */
  refused: string | null;
  /** true when the call is a repeat of a write that already happened */
  alreadyWritten: boolean;
}

/**
 * The preview: everything a real write would do, and nothing done. The refusal
 * text is the same string the write throws, so "what would happen" and "what
 * happened" cannot drift.
 */
export function previewBulkLog(db: Db, input: McpLogWorkoutInput): BulkLogPreview {
  const slot = bulkLogSlotOf(input);
  // the slot has to exist: a preview that cannot be written is a phantom
  if (slot !== null) requirePlannedSession(db, slot.planId, slot.weekIndex, slot.sessionIndex);
  const { ref, minted } = bulkLogRefOf(input);
  const exercises = mapExercises(input, ref);
  const existing = sessionByRef(db, ref);
  const occupant = slot === null ? null : findSessionBySlot(db, slot);
  const labels = equipmentLabels(db);

  const refusal = refusalFor({ slot, ref, existing, occupant, mapped: exercises, confirm: true });
  const repeat = existing === null ? null : repeatOf(existing, exercises);

  return {
    dryRun: true,
    ref,
    refMinted: minted,
    wouldWrite: {
      ref,
      date: input.date,
      title: input.sessionTitle,
      plan: slot,
      durationMin: input.durationMin ?? null,
      feltRpe: input.feltRpe ?? null,
      exercises: exercises.map((exercise) => ({
        position: exercise.position,
        name: exercise.name,
        exerciseId: exercise.exerciseId,
        sets: exercise.sets.map((set) => {
          const words = wordsOf(
            set.input.bands,
            set.input.attachments,
            set.input.setup?.doubled === true,
            labels,
          );
          return {
            position: set.position,
            reps: set.input.reps ?? null,
            kg: set.input.kg ?? null,
            rir: set.input.rir ?? null,
            rpe: set.input.rpe ?? null,
            romMm: set.input.romMm ?? null,
            setup: set.input.setup ?? null,
            bands: (set.input.bands ?? []).map((band) => ({
              equipmentId: band.equipmentId,
              label: labels.get(band.equipmentId) ?? null,
            })),
            attachments: set.input.attachments ?? [],
            ...words,
            comparable: comparableSetsFromSessions(db, {
              exerciseId: exercise.exerciseId,
              name: exercise.name,
              setIndex: set.position,
              ...(set.input.setup === undefined ? {} : { setup: set.input.setup }),
              ...(set.input.bands === undefined ? {} : { bands: set.input.bands }),
              ...(set.input.attachments === undefined
                ? {}
                : { attachments: set.input.attachments }),
              romMm: set.input.romMm ?? null,
              ...(existing === null ? {} : { excludeSessionRef: ref }),
            }),
          };
        }),
      })),
    },
    wouldReplace:
      existing === null
        ? null
        : {
            ref: existing.ref,
            status: existing.status,
            date: existing.date,
            title: existing.title,
            version: existing.version,
            setsLogged: sessionLoggedSets(existing),
          },
    needsConfirm: refusal === null && existing !== null && repeat === null,
    refused: refusal,
    alreadyWritten: repeat !== null,
  };
}

// ---- the write -------------------------------------------------------------

export interface BulkLogComparableEntry {
  exerciseName: string;
  setIndex: number;
  reps: number | null;
  comparable: WorkoutComparableAnswer;
}

export interface BulkLogResult {
  sessionRef: string;
  refMinted: boolean;
  /** true when this call created the session row */
  created: boolean;
  /** true when the call was a repeat of a write that already happened */
  alreadyWritten: boolean;
  wrote: {
    exercises: number;
    sets: number;
    bands: number;
    attachments: number;
  };
  session: WorkoutSessionTreeView;
  comparable: BulkLogComparableEntry[];
}

interface ExistingView {
  ref: string;
  status: string;
  date: string;
  title: string;
  version: number;
  exercises: Array<{ position: number; sets: WorkoutSetView[] }>;
}

/**
 * Why a real write would refuse, in the words it uses — null when it would
 * write. One function so the preview and the write cannot disagree.
 */
function refusalFor(args: {
  slot: BulkLogSlot | null;
  ref: string;
  existing: ExistingView | null;
  occupant: { ref: string; status: string; date: string; title: string } | null;
  mapped: ReadonlyArray<MappedExercise>;
  confirm: boolean;
}): string | null {
  const { slot, ref, existing, occupant, mapped, confirm } = args;
  if (slot !== null && occupant !== null && occupant.ref !== ref) {
    return (
      `plan slot ${slot.planId}/${slot.weekIndex}/${slot.sessionIndex} is held by session ${occupant.ref}` +
      ` (${occupant.status}, ${occupant.date}, "${occupant.title}") — log_workout never replaces another session:` +
      ' correct one set through the session screen or discard that session first'
    );
  }
  if (existing === null) return null;
  if (existing.status === 'paused') {
    return `session ${ref} is paused (${existing.date}, "${existing.title}") — resume it before adding sets; nothing was written`;
  }
  if (existing.status === 'complete' || existing.status === 'abandoned') {
    if (repeatOf(existing, mapped) !== null) return null;
    return (
      `session ${ref} is ${existing.status} (${existing.date}, "${existing.title}") — a receipt is not rewritten;` +
      ' pass a new sessionRef to log a separate session'
    );
  }
  const logged = sessionLoggedSets(existing);
  if (logged > 0 && !confirm) {
    return `log_workout would replace session ${ref} (${existing.date}, "${existing.title}", ${logged} logged set${
      logged === 1 ? '' : 's'
    }) — pass confirm: true after the owner agrees, or dry_run: true to preview`;
  }
  return null;
}

/**
 * Is this call the same call that already produced the stored session? Compared
 * on exactly what a bulk log writes: one logged set per (exercise, position)
 * with the same reps, load, RIR/RPE, sweep and rig. Anything else means the
 * caller is trying to rewrite a receipt, which is refused by name instead.
 */
function repeatOf(existing: ExistingView, mapped: ReadonlyArray<MappedExercise>): string | null {
  const sets = flatSets(mapped);
  const stored = new Map<string, WorkoutSetView>();
  for (const exercise of existing.exercises) {
    for (const set of exercise.sets) {
      if (set.state !== 'logged') continue;
      stored.set(`${exercise.position}:${set.position}`, set);
    }
  }
  if (stored.size !== sets.length) return null;
  for (const set of sets) {
    const row = stored.get(`${set.exercisePosition}:${set.position}`);
    if (row === undefined) return null;
    if (row.reps !== (set.input.reps ?? null)) return null;
    if ((row.kg ?? null) !== (set.input.kg ?? null)) return null;
    if ((row.rir ?? null) !== (set.input.rir ?? null)) return null;
    if ((row.rpe ?? null) !== (set.input.rpe ?? null)) return null;
    if ((row.romMm ?? null) !== (set.input.romMm ?? null)) return null;
    const differs = signatureDifferences(signatureFromView(row), signatureFromInput(set.input));
    if (differs.length > 0) return null;
  }
  return existing.ref;
}

/**
 * Write the whole session, once.
 *
 * The sets are written by the service, position by position, and the session is
 * closed with the CAS version the write itself read — so nothing here can add a
 * second row to a set that already exists, and a second close cannot write a
 * second end time.
 */
export function writeBulkLog(db: Db, input: McpLogWorkoutInput, confirm = false): BulkLogResult {
  const slot = bulkLogSlotOf(input);
  if (slot !== null) requirePlannedSession(db, slot.planId, slot.weekIndex, slot.sessionIndex);
  const { ref, minted } = bulkLogRefOf(input);
  const mapped = mapExercises(input, ref);
  const existing = sessionByRef(db, ref);
  const occupant = slot === null ? null : findSessionBySlot(db, slot);

  // A repeat of a write that already happened writes nothing and says so.
  if (existing !== null && repeatOf(existing, mapped) !== null) {
    return result(db, ref, minted, true, false);
  }

  const refusal = refusalFor({ slot, ref, existing, occupant, mapped, confirm });
  if (refusal !== null) throw new TRPCError({ code: 'CONFLICT', message: refusal });

  let created = false;
  if (existing === null) {
    // A measured duration implies when the session started — and closeSession
    // then records the caller's number rather than re-deriving one.
    const startedAt =
      input.durationMin == null ? null : Date.now() - Math.round(input.durationMin * 60_000);
    openSession(db, {
      ref,
      date: input.date,
      title: input.sessionTitle,
      plan: slot,
      startedAt,
      exercises: mapped.map((exercise) => ({
        position: exercise.position,
        name: exercise.name,
        exerciseId: exercise.exerciseId,
        targetSets: exercise.sets.length,
      })),
    });
    created = true;
  }

  const targets = prescriptionOf(db, ref);
  for (const set of flatSets(mapped)) {
    const target = targets.get(set.exercisePosition);
    upsertSet(db, {
      ...set.input,
      ref,
      exercise: {
        ...set.input.exercise,
        // the payload carries sets, not the prescription: a slot seeded from the
        // plan keeps its targets (a PUT of the slot would otherwise clear them)
        ...(target ?? {}),
      },
    } as SetUpsertInput);
  }

  const beforeClose = sessionByRef(db, ref);
  if (beforeClose === null) throw new Error(`session ${ref} vanished mid-write`);
  closeSession(db, {
    ref,
    version: beforeClose.version,
    feltRpe: input.feltRpe ?? null,
    durationMin: input.durationMin ?? null,
    notes: input.notes ?? null,
  });
  const closed = sessionByRef(db, ref);
  if (closed === null) throw new Error(`session ${ref} vanished before its receipt`);
  return result(db, ref, minted, false, created);
}

/** The slot targets an existing session already carries, by exercise position. */
function prescriptionOf(
  db: Db,
  ref: string,
): Map<
  number,
  {
    targetReps: string | null;
    targetLoad: string | null;
    targetRpe: number | null;
    notes: string | null;
  }
> {
  const map = new Map<
    number,
    {
      targetReps: string | null;
      targetLoad: string | null;
      targetRpe: number | null;
      notes: string | null;
    }
  >();
  const view = sessionByRef(db, ref);
  if (view === null) return map;
  for (const exercise of view.exercises) {
    map.set(exercise.position, {
      targetReps: exercise.targetReps ?? null,
      targetLoad: exercise.targetLoad ?? null,
      targetRpe: exercise.targetRpe ?? null,
      notes: exercise.notes ?? null,
    });
  }
  return map;
}

/** The stored session read back in W3's shape, with per-set history beside it. */
function result(
  db: Db,
  ref: string,
  minted: boolean,
  alreadyWritten: boolean,
  created: boolean,
): BulkLogResult {
  const session = sessionByRef(db, ref);
  if (session === null) throw new Error(`session ${ref} vanished before it could be read back`);
  const sets = session.exercises.flatMap((exercise) => exercise.sets);
  return {
    sessionRef: ref,
    refMinted: minted,
    created,
    alreadyWritten,
    wrote: alreadyWritten
      ? { exercises: 0, sets: 0, bands: 0, attachments: 0 }
      : {
          exercises: session.exercises.length,
          sets: sets.filter((set) => set.state === 'logged').length,
          bands: sets.reduce((total, set) => total + set.bands.length, 0),
          attachments: sets.reduce((total, set) => total + set.attachments.length, 0),
        },
    session,
    comparable: session.exercises.flatMap((exercise) =>
      exercise.sets
        .filter((set) => set.state === 'logged')
        .map((set) => ({
          exerciseName: exercise.name,
          setIndex: set.position,
          reps: set.reps,
          comparable: comparableSetsFromSessions(db, {
            exerciseId: exercise.exerciseId,
            name: exercise.name,
            setIndex: set.position,
            setup: {
              doubled: set.setup.doubled,
              orientation: set.setup.orientation,
              spacers: set.setup.spacers,
              platformId: set.setup.platformId,
              ropeLoops: set.setup.ropeLoops,
            },
            bands: set.bands.map((band) => ({ equipmentId: band.equipmentId })),
            attachments: set.attachments.map((row) => ({
              attachment: row.attachment,
              ...(row.equipmentId === null ? {} : { equipmentId: row.equipmentId }),
              ...(row.label === null ? {} : { label: row.label }),
            })),
            romMm: set.romMm,
            excludeSessionRef: ref,
          }),
        })),
    ),
  };
}
