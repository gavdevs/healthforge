// The session write path — docs/plans/workouts-rebuild.md §8.4, tasks 2.2, 2.3, 2.5.
//
// Five writes and no sixth: `openSession` (the idempotent upsert keyed by `ref`),
// `upsertSet` (one row, keyed by position), `pauseSession`, `resumeSession`,
// `closeSession`, `abandonSession` (status transitions, compare-and-set on
// `version`). There is no whole-session replace anywhere: the old path rewrote a
// `workout_logs` JSON row, which is exactly why a half-finished session had no
// state and a retry could rewrite history.
//
// The four properties this file exists to keep, each with a test in
// `sessions.test.ts`:
//
//   • IDENTITY IS THE REF. A session is created once per client-minted `ref`; a
//     retried open returns the stored row with its sets. A second live session on
//     the same planned slot is refused with the occupant attached, and abandoning
//     frees the slot without deleting what it recorded.
//   • POSITION IS THE KEY. A set write is an upsert on
//     `(session_exercise_id, position)`, and it is the row's whole state, so a
//     retry with the same body writes NOTHING (not even `updated_at`) and an edit
//     is an update to the same row id. No insert path can create a second row.
//   • ONE KIND OF LOAD. A set is a positive mass OR a band stack. A stack has no
//     mass (`kg` is stored NULL, never 0-as-a-load); a bodyweight set stores the
//     explicit 0 it recorded. The force interval is snapshotted here, at write
//     time, from the one module the backfill also uses — and a missing basis is a
//     null with a reason, never a zero.
//   • THE VERSION IS THE LOCK. Every status transition carries the version the
//     caller read. A stale one is refused with the current session attached
//     (`cause.session`), so the client re-reads instead of overwriting; a close
//     can therefore never write a second end time.
//
// Reads: `sessionView` is the one read-back of a session's tree. W3's richer
// session read extends this rather than duplicating it, and the conflict payload
// is built from it.

import type {
  SessionAbandonInput,
  SessionCloseInput,
  SessionExerciseView,
  SessionOpenInput,
  SessionStatus,
  SessionTransitionInput,
  SessionView,
  SetAttachmentView,
  SetBandView,
  SetForceBasis,
  SetForceView,
  SetSetupInput,
  SetState,
  SetUpsertInput,
  SetView,
} from '@healthforge/shared/schemas';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';

import type { Db } from '../../db/client';
import {
  equipment,
  workoutSessionExercises,
  workoutSessions,
  workoutSetAttachments,
  workoutSetBands,
  workoutSets,
} from '../../db/schema';
import { type ForceStackEntry, forceSnapshot, modelledBand } from './force';
import { requirePlannedSession } from './service';

type SessionRow = typeof workoutSessions.$inferSelect;
type ExerciseRow = typeof workoutSessionExercises.$inferSelect;
type SetRow = typeof workoutSets.$inferSelect;

/** 43.5 min, not 43 — a real measured duration keeps its half-minute. */
function roundMinutes(minutes: number): number {
  return Math.round(minutes * 10) / 10;
}

function ms(value: Date | null): number | null {
  return value === null ? null : value.getTime();
}

// ---- reads ----

function findSessionRow(db: Db, ref: string): SessionRow | null {
  return db.select().from(workoutSessions).where(eq(workoutSessions.ref, ref)).get() ?? null;
}

/** The live (non-abandoned) session holding a planned slot, if any. */
export function findSessionBySlot(
  db: Db,
  slot: { planId: number; weekIndex: number; sessionIndex: number },
): SessionRow | null {
  return (
    db
      .select()
      .from(workoutSessions)
      .where(
        and(
          eq(workoutSessions.planId, slot.planId),
          eq(workoutSessions.weekIndex, slot.weekIndex),
          eq(workoutSessions.sessionIndex, slot.sessionIndex),
          ne(workoutSessions.status, 'abandoned'),
        ),
      )
      .get() ?? null
  );
}

function findExerciseRow(db: Db, sessionId: number, position: number): ExerciseRow | null {
  return (
    db
      .select()
      .from(workoutSessionExercises)
      .where(
        and(
          eq(workoutSessionExercises.sessionId, sessionId),
          eq(workoutSessionExercises.position, position),
        ),
      )
      .get() ?? null
  );
}

function findSetRow(db: Db, sessionExerciseId: number, position: number): SetRow | null {
  return (
    db
      .select()
      .from(workoutSets)
      .where(
        and(
          eq(workoutSets.sessionExerciseId, sessionExerciseId),
          eq(workoutSets.position, position),
        ),
      )
      .get() ?? null
  );
}

/**
 * One session's whole tree, ordered. Every value here is what the tables hold —
 * a band set's `kg` is null because a stack has no mass, a missing force is null
 * with its basis beside it, and a set's `state` is the only thing that says
 * whether the numbers are actuals.
 */
export function sessionView(db: Db, ref: string): SessionView | null {
  const row = findSessionRow(db, ref);
  if (row === null) return null;

  const exercises = db
    .select()
    .from(workoutSessionExercises)
    .where(eq(workoutSessionExercises.sessionId, row.id))
    .orderBy(asc(workoutSessionExercises.position))
    .all();
  const exerciseIds = exercises.map((exercise) => exercise.id);

  const sets =
    exerciseIds.length === 0
      ? []
      : db
          .select()
          .from(workoutSets)
          .where(inArray(workoutSets.sessionExerciseId, exerciseIds))
          .orderBy(asc(workoutSets.sessionExerciseId), asc(workoutSets.position))
          .all();
  const setIds = sets.map((set) => set.id);

  const bands =
    setIds.length === 0
      ? []
      : db
          .select()
          .from(workoutSetBands)
          .where(inArray(workoutSetBands.setId, setIds))
          .orderBy(asc(workoutSetBands.setId), asc(workoutSetBands.position))
          .all();
  const attachments =
    setIds.length === 0
      ? []
      : db
          .select()
          .from(workoutSetAttachments)
          .where(inArray(workoutSetAttachments.setId, setIds))
          .orderBy(asc(workoutSetAttachments.setId), asc(workoutSetAttachments.position))
          .all();

  const bandsBySet = new Map<number, SetBandView[]>();
  for (const band of bands) {
    const list = bandsBySet.get(band.setId) ?? [];
    list.push({ position: band.position, equipmentId: band.equipmentId });
    bandsBySet.set(band.setId, list);
  }
  const attachmentsBySet = new Map<number, SetAttachmentView[]>();
  for (const attachment of attachments) {
    const list = attachmentsBySet.get(attachment.setId) ?? [];
    list.push({
      position: attachment.position,
      attachment: attachment.attachment as SetAttachmentView['attachment'],
      equipmentId: attachment.equipmentId,
      label: attachment.label,
    });
    attachmentsBySet.set(attachment.setId, list);
  }

  const setsByExercise = new Map<number, SetView[]>();
  for (const set of sets) {
    const list = setsByExercise.get(set.sessionExerciseId) ?? [];
    list.push(setToView(set, bandsBySet.get(set.id) ?? [], attachmentsBySet.get(set.id) ?? []));
    setsByExercise.set(set.sessionExerciseId, list);
  }

  const exerciseViews: SessionExerciseView[] = exercises.map((exercise) => ({
    id: exercise.id,
    position: exercise.position,
    exerciseId: exercise.exerciseId,
    name: exercise.name,
    targetSets: exercise.targetSets,
    targetReps: exercise.targetReps,
    targetLoad: exercise.targetLoad,
    targetRpe: exercise.targetRpe,
    notes: exercise.notes,
    sets: setsByExercise.get(exercise.id) ?? [],
  }));

  return {
    id: row.id,
    ref: row.ref,
    date: row.date,
    planId: row.planId,
    weekIndex: row.weekIndex,
    sessionIndex: row.sessionIndex,
    title: row.title,
    status: row.status as SessionStatus,
    version: row.version,
    startedAt: ms(row.startedAt),
    endedAt: ms(row.endedAt),
    durationMin: row.durationMin,
    feltRpe: row.feltRpe,
    notes: row.notes,
    legacyLogId: row.legacyLogId,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    exercises: exerciseViews,
  };
}

function setToView(set: SetRow, bands: SetBandView[], attachments: SetAttachmentView[]): SetView {
  const force: SetForceView | null =
    set.forceBasis === null
      ? null
      : {
          loN: set.forceLoN,
          hiN: set.forceHiN,
          workJ: set.workJ,
          lambdaLo: set.lambdaLo,
          lambdaHi: set.lambdaHi,
          method: set.forceMethod,
          basis: set.forceBasis as SetForceBasis,
          computedAt: ms(set.computedAt),
        };
  const hasCadence =
    set.cadenceDownS !== null || set.cadencePauseS !== null || set.cadenceUpS !== null;

  return {
    id: set.id,
    position: set.position,
    state: set.state as SetState,
    reps: set.reps,
    kg: set.kg,
    rir: set.rir,
    rpe: set.rpe,
    cadence: hasCadence
      ? { downS: set.cadenceDownS, pauseS: set.cadencePauseS, upS: set.cadenceUpS }
      : null,
    romMm: set.romMm,
    setup: {
      doubled: set.doubled === 1,
      orientation: set.orientation as SetView['setup']['orientation'],
      spacers: set.spacers,
      platformId: set.platformId,
      ropeLoops: set.ropeLoops,
    },
    setupVariance: set.setupVariance === 1,
    legacyBandSetup: set.legacyBandSetup,
    bands,
    attachments,
    force,
    createdAt: set.createdAt.getTime(),
    updatedAt: set.updatedAt.getTime(),
  };
}

/** A session, or a NOT_FOUND naming the ref — every write starts from one. */
function requireSession(db: Db, ref: string): SessionRow {
  const row = findSessionRow(db, ref);
  if (row === null) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: `session ${ref} is not open — open it first (workouts.sessions.open)`,
    });
  }
  return row;
}

// ---- refusals ----

/**
 * A CAS refusal: the caller's version is not the stored one (or the transition is
 * not allowed from the stored status). The current session rides along — as
 * `cause.session` on the error object, and as `data.session` on the wire (the
 * narrow formatter in `trpcInit.ts` publishes it) — so the client re-reads and
 * retries against what is really there instead of overwriting it. tRPC maps
 * CONFLICT to HTTP 409.
 */
function conflict(message: string, ref: string, db: Db): never {
  const current = sessionView(db, ref);
  throw new TRPCError({
    code: 'CONFLICT',
    message: `${message} — the stored session is attached as cause.session; re-read it and retry`,
    cause: { session: current },
  });
}

function refuse(message: string): never {
  throw new TRPCError({ code: 'BAD_REQUEST', message });
}

// ---- open ----

/**
 * Open a session by `ref` — the idempotent upsert of §8.4 (`PUT /workouts.sessions{ref}`).
 *
 * A ref that already exists is the SAME session: while it is `active` it takes the
 * latest date and title (an edit, not a new row) and refuses a *different* slot,
 * and once it is `paused`, `complete` or `abandoned` it is returned exactly as
 * stored — a retry must not reopen or rewrite a session the owner stopped.
 *
 * A slot is filled by one live session only. Opening a second ref on an occupied
 * slot is refused with the occupant attached; abandoning frees it.
 *
 * `exercises` seeds the slots and one `pending` set per prescribed set, so a
 * partial session has real pending rows (the NEXT marker, §8.4). With a `plan`
 * slot and no `exercises`, the plan's own prescription seeds them. Seeding happens
 * on create only — an existing session is never re-seeded behind the owner's back.
 */
export function openSession(db: Db, input: SessionOpenInput): SessionView {
  const now = Date.now();
  const slot = input.plan ?? null;

  if (slot !== null) {
    // the slot has to exist on a real plan: a session cannot fulfil nothing
    requirePlannedSession(db, slot.planId, slot.weekIndex, slot.sessionIndex);
  }

  const existing = findSessionRow(db, input.ref);
  if (existing !== null) {
    // A ref that already exists is the same session. While it is `active` the
    // retry may correct the date and title; once it is paused/complete/abandoned
    // it is returned exactly as stored — a retry must not reopen a stopped session.
    if (existing.status !== 'active') return sessionView(db, input.ref) as SessionView;

    // The slot is fixed at open: a caller that sends a different one is confused
    // (or is about to overwrite a plan link), so it is refused rather than moved.
    if (
      slot !== null &&
      (existing.planId !== slot.planId ||
        existing.weekIndex !== slot.weekIndex ||
        existing.sessionIndex !== slot.sessionIndex)
    ) {
      refuse(
        `session ${input.ref} already fulfils plan ${existing.planId} week ${existing.weekIndex} session ${existing.sessionIndex} — a ref's slot is fixed at open`,
      );
    }
    if (existing.date !== input.date || existing.title !== input.title) {
      db.update(workoutSessions)
        .set({ date: input.date, title: input.title, updatedAt: new Date(now) })
        .where(eq(workoutSessions.id, existing.id))
        .run();
    }
    return sessionView(db, input.ref) as SessionView;
  }

  if (slot !== null) {
    const occupant = findSessionBySlot(db, slot);
    if (occupant !== null) {
      conflict(
        `plan slot ${slot.planId}/${slot.weekIndex}/${slot.sessionIndex} is held by session ${occupant.ref}`,
        occupant.ref,
        db,
      );
    }
  }

  // The prescription: what the caller sent, else the plan's own session.
  const prescribed =
    input.exercises ??
    (slot === null
      ? []
      : requirePlannedSession(db, slot.planId, slot.weekIndex, slot.sessionIndex).exercises.map(
          (exercise, position) => ({
            position,
            name: exercise.name,
            exerciseId: exercise.exerciseId ?? null,
            targetSets: exercise.sets,
            targetReps: exercise.repTarget,
            targetLoad: exercise.loadScheme ?? null,
            targetRpe: exercise.rpeTarget ?? null,
            notes: exercise.notes ?? null,
          }),
        ));

  db.transaction((tx) => {
    const sessionId = Number(
      tx
        .insert(workoutSessions)
        .values({
          ref: input.ref,
          date: input.date,
          planId: slot?.planId ?? null,
          weekIndex: slot?.weekIndex ?? null,
          sessionIndex: slot?.sessionIndex ?? null,
          title: input.title,
          status: 'active',
          version: 0,
          startedAt: new Date(input.startedAt ?? now),
          createdAt: new Date(now),
          updatedAt: new Date(now),
        })
        .returning({ id: workoutSessions.id })
        .get().id,
    );

    for (const exercise of prescribed) {
      const exerciseId = Number(
        tx
          .insert(workoutSessionExercises)
          .values({
            sessionId,
            position: exercise.position,
            exerciseId: exercise.exerciseId ?? null,
            name: exercise.name,
            targetSets: exercise.targetSets ?? null,
            targetReps: exercise.targetReps ?? null,
            targetLoad: exercise.targetLoad ?? null,
            targetRpe: exercise.targetRpe ?? null,
            notes: exercise.notes ?? null,
          })
          .returning({ id: workoutSessionExercises.id })
          .get().id,
      );
      // one pending row per prescribed set: "pending" is a real state (§8.3.2),
      // and the NEXT marker needs a row that exists
      for (let position = 0; position < (exercise.targetSets ?? 0); position++) {
        tx.insert(workoutSets)
          .values({
            sessionExerciseId: exerciseId,
            position,
            state: 'pending',
            createdAt: new Date(now),
            updatedAt: new Date(now),
          })
          .run();
      }
    }
  });

  return sessionView(db, input.ref) as SessionView;
}

// ---- the set write ----

/** The setup columns a set stores, resolved from the ONE setup object (§13). */
function setupColumns(setup: SetSetupInput | undefined) {
  return {
    doubled: setup?.doubled === true ? 1 : 0,
    orientation: setup?.orientation ?? null,
    spacers: setup?.spacers ?? null,
    platformId: setup?.platformId ?? null,
    ropeLoops: setup?.ropeLoops ?? null,
  };
}

/** The phrasing every refusal about one set uses, so a test can name the row it saw. */
function setLabel(input: SetUpsertInput): string {
  return `set ${input.exercise.position}.${input.position}`;
}

/**
 * Write one set — `PUT /workouts.sessions/{ref}/exercises/{i}/sets/{j}`, keyed by
 * `(session_exercise_id, position)`.
 *
 * The body is the row's whole state (a PUT, not a patch): an omitted field is a
 * cleared field, which is what makes a retry a true no-op rather than a slow drift.
 * The force interval is snapshotted here from the same module the backfill uses;
 * `workJ` includes the reps. A set written by this path can never be `varianced`
 * (§13) — the live model has no place for a per-band disagreement — but a
 * correction to a migrated set keeps the legacy flag and JSON it came with.
 */
export function upsertSet(db: Db, input: SetUpsertInput): SessionView {
  const now = Date.now();
  const label = setLabel(input);

  db.transaction((tx) => {
    const session = requireSession(db, input.ref);
    if (session.status === 'complete' || session.status === 'abandoned') {
      conflict(
        `a ${session.status} session is a receipt — it does not take new set writes`,
        input.ref,
        db,
      );
    }

    const state = input.state;
    const bandIds = (input.bands ?? []).map((band) => band.equipmentId);
    const isBandSet = bandIds.length > 0;
    const reps = input.reps ?? null;
    const requestedKg = input.kg ?? null;

    // §8.3.1 — one kind of load (checked here as well as in the schema: the
    // service is the boundary MCP and the phone also call). Checked before the
    // normalisation below, so the refusal names what the caller actually sent.
    if (isBandSet && requestedKg !== null && requestedKg > 0) {
      refuse(`${label} is one kind of load: a positive mass or a band stack, never both`);
    }
    /** A stack has no mass: it is stored NULL, and zero is never dressed up as a load. */
    const kg = isBandSet ? null : requestedKg;
    // §8.3.2 — a logged set carries its reps; pending/skipped carry no actuals
    if (state === 'logged') {
      if (reps === null) {
        refuse(
          `${label}: a logged set needs its reps — 0 is a legal recorded attempt, empty is not`,
        );
      }
      if (kg === null && !isBandSet) {
        refuse(`${label}: a logged set records its load — kg (0 for bodyweight) or the band stack`);
      }
    } else if (reps !== null || kg !== null || isBandSet || input.romMm != null) {
      refuse(`${label} is ${state}: only a logged set carries actuals, this write carries some`);
    }

    const seen = new Set<number>();
    for (const equipmentId of bandIds) {
      if (seen.has(equipmentId)) {
        refuse(
          `${label}: each band appears once per set — two of the same band are setup.doubled, not a repeated row`,
        );
      }
      seen.add(equipmentId);
    }

    // Resolve the stack against the library: a band set points at real rows.
    const platformId = input.setup?.platformId ?? null;
    const referenced = [...new Set([...bandIds, ...(platformId === null ? [] : [platformId])])];
    const rows =
      referenced.length === 0
        ? []
        : db.select().from(equipment).where(inArray(equipment.id, referenced)).all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const equipmentId of referenced) {
      if (!byId.has(equipmentId)) {
        refuse(`${label}: equipment ${equipmentId} is not in the library`);
      }
    }

    const entries: ForceStackEntry[] = bandIds.map((equipmentId) => {
      const row = byId.get(equipmentId);
      if (row === undefined) refuse(`${label}: equipment ${equipmentId} is not in the library`);
      return {
        equipmentId,
        doubled: input.setup?.doubled === true,
        band: modelledBand({
          kind: row.kind,
          stiffnessLbf: row.stiffnessLbf,
          lambdaHi: row.lambdaHi,
          lambdaLo: row.lambdaLo,
          // the library's own name for a band's rest length
          restLengthIn: row.lengthIn,
        }),
      };
    });

    const force =
      state === 'logged' && isBandSet ? forceSnapshot(entries, input.romMm, reps, now) : null;
    const setup = setupColumns(input.setup);
    const cadence = input.cadence ?? null;

    const values = {
      state,
      reps,
      kg,
      rir: input.rir ?? null,
      rpe: input.rpe ?? null,
      ...setup,
      cadenceDownS: cadence?.downS ?? null,
      cadencePauseS: cadence?.pauseS ?? null,
      cadenceUpS: cadence?.upS ?? null,
      romMm: input.romMm ?? null,
      forceLoN: force?.forceLoN ?? null,
      forceHiN: force?.forceHiN ?? null,
      workJ: force?.workJ ?? null,
      lambdaLo: force?.lambdaLo ?? null,
      lambdaHi: force?.lambdaHi ?? null,
      forceMethod: force?.forceMethod ?? null,
      forceBasis: force?.forceBasis ?? null,
      computedAt: force?.computedAt == null ? null : new Date(force.computedAt),
    };

    // The slot: upserted by position under the same discipline as the set, so a
    // phone that resumes with only its own draft in hand can write in one call.
    const slotRow = findExerciseRow(db, session.id, input.exercise.position);
    const slotValues = {
      exerciseId: input.exercise.exerciseId ?? null,
      name: input.exercise.name,
      targetSets: input.exercise.targetSets ?? null,
      targetReps: input.exercise.targetReps ?? null,
      targetLoad: input.exercise.targetLoad ?? null,
      targetRpe: input.exercise.targetRpe ?? null,
      notes: input.exercise.notes ?? null,
    };
    const sessionExerciseId =
      slotRow === null
        ? Number(
            tx
              .insert(workoutSessionExercises)
              .values({ sessionId: session.id, position: input.exercise.position, ...slotValues })
              .returning({ id: workoutSessionExercises.id })
              .get().id,
          )
        : (() => {
            if (
              slotRow.exerciseId !== slotValues.exerciseId ||
              slotRow.name !== slotValues.name ||
              slotRow.targetSets !== slotValues.targetSets ||
              slotRow.targetReps !== slotValues.targetReps ||
              slotRow.targetLoad !== slotValues.targetLoad ||
              slotRow.targetRpe !== slotValues.targetRpe ||
              slotRow.notes !== slotValues.notes
            ) {
              tx.update(workoutSessionExercises)
                .set(slotValues)
                .where(eq(workoutSessionExercises.id, slotRow.id))
                .run();
            }
            return slotRow.id;
          })();

    const existing = findSetRow(db, sessionExerciseId, input.position);
    const setId =
      existing === null
        ? Number(
            tx
              .insert(workoutSets)
              .values({
                sessionExerciseId,
                position: input.position,
                ...values,
                // a live set is never varianced: the live model cannot disagree
                setupVariance: 0,
                legacyBandSetup: null,
                createdAt: new Date(now),
                updatedAt: new Date(now),
              })
              .returning({ id: workoutSets.id })
              .get().id,
          )
        : (() => {
            // a retry with the same body writes nothing at all — not even
            // updated_at, so "retried" is indistinguishable from "never happened"
            if (!sameSet(existing, values)) {
              tx.update(workoutSets)
                .set({ ...values, updatedAt: new Date(now) })
                .where(eq(workoutSets.id, existing.id))
                .run();
            }
            return existing.id;
          })();

    // The ordered lists. Attachments upsert by position and drop the positions the
    // write no longer names; bands are replaced whole when they differ, because
    // `UNIQUE(set_id, equipment_id)` makes an in-place reorder collide mid-write.
    const wantedAttachments = input.attachments ?? [];
    for (const [position, attachment] of wantedAttachments.entries()) {
      const attachmentValues = {
        attachment: attachment.attachment,
        equipmentId: attachment.equipmentId ?? null,
        label: attachment.label ?? null,
      };
      const current = db
        .select()
        .from(workoutSetAttachments)
        .where(
          and(eq(workoutSetAttachments.setId, setId), eq(workoutSetAttachments.position, position)),
        )
        .get();
      if (current === undefined) {
        tx.insert(workoutSetAttachments)
          .values({ setId, position, ...attachmentValues })
          .run();
      } else if (
        current.attachment !== attachmentValues.attachment ||
        current.equipmentId !== attachmentValues.equipmentId ||
        current.label !== attachmentValues.label
      ) {
        tx.update(workoutSetAttachments)
          .set(attachmentValues)
          .where(eq(workoutSetAttachments.id, current.id))
          .run();
      }
    }
    tx.delete(workoutSetAttachments)
      .where(
        and(
          eq(workoutSetAttachments.setId, setId),
          sql`${workoutSetAttachments.position} >= ${wantedAttachments.length}`,
        ),
      )
      .run();

    const currentBands = db
      .select()
      .from(workoutSetBands)
      .where(eq(workoutSetBands.setId, setId))
      .orderBy(asc(workoutSetBands.position))
      .all();
    const bandsChanged =
      currentBands.length !== bandIds.length ||
      currentBands.some((band, index) => band.equipmentId !== bandIds[index]);
    if (bandsChanged) {
      tx.delete(workoutSetBands).where(eq(workoutSetBands.setId, setId)).run();
      for (const [position, equipmentId] of bandIds.entries()) {
        tx.insert(workoutSetBands).values({ setId, position, equipmentId }).run();
      }
    }
  });

  return sessionView(db, input.ref) as SessionView;
}

/** The columns a set write owns, compared field by field so a retry writes nothing. */
const COMPARED_SET_COLUMNS = [
  'state',
  'reps',
  'kg',
  'rir',
  'rpe',
  'doubled',
  'orientation',
  'spacers',
  'platformId',
  'ropeLoops',
  'cadenceDownS',
  'cadencePauseS',
  'cadenceUpS',
  'romMm',
  'forceLoN',
  'forceHiN',
  'workJ',
  'lambdaLo',
  'lambdaHi',
  'forceMethod',
  'forceBasis',
] as const;

/**
 * Is the stored row already exactly what this write says? `computed_at` is
 * deliberately not compared: a retry recomputes the same interval from the same
 * inputs, and the stored snapshot's timestamp is not part of the row's state.
 */
function sameSet(current: SetRow, values: Partial<SetRow>): boolean {
  return COMPARED_SET_COLUMNS.every((column) => current[column] === values[column]);
}

// ---- transitions ----

/**
 * One status transition, compare-and-set on `version`.
 *
 * A stale version (or a transition the stored status does not allow) is refused
 * with the current session attached; the same target WITH the current version is
 * an idempotent re-read (a client that re-read before retrying is not punished).
 * Every write bumps `version` by one and stamps `updated_at`.
 */
function transition(
  db: Db,
  input: SessionTransitionInput,
  allowedFrom: readonly SessionStatus[],
  to: SessionStatus,
  patch: (
    current: SessionRow,
    now: number,
  ) => Partial<typeof workoutSessions.$inferInsert> = () => ({}),
): SessionView {
  const now = Date.now();
  db.transaction((tx) => {
    const current = requireSession(db, input.ref);
    if (current.version !== input.version) {
      conflict(
        `session ${input.ref} is at version ${current.version}, this write expected ${input.version}`,
        input.ref,
        db,
      );
    }
    if (current.status === to) return; // same target, current version: nothing to write
    if (!allowedFrom.includes(current.status as SessionStatus)) {
      conflict(`session ${input.ref} is ${current.status}: it cannot become ${to}`, input.ref, db);
    }
    tx.update(workoutSessions)
      .set({
        status: to,
        version: current.version + 1,
        updatedAt: new Date(now),
        ...patch(current, now),
      })
      .where(eq(workoutSessions.id, current.id))
      .run();
  });
  return sessionView(db, input.ref) as SessionView;
}

/** "Not today" — the session keeps every set it has and can be resumed by ref. */
export function pauseSession(db: Db, input: SessionTransitionInput): SessionView {
  return transition(db, input, ['active'], 'paused');
}

/** Resume: `paused → active`, the same ref, the same sets. */
export function resumeSession(db: Db, input: SessionTransitionInput): SessionView {
  return transition(db, input, ['paused'], 'active');
}

/**
 * Finish. `complete` is the only status that counts toward completion and totals
 * (§8.4), so the end time is written once and the version makes a second close a
 * conflict rather than a second end time.
 *
 * `durationMin`: the caller's measured value when it has one, else the elapsed
 * time between the stored start and the end — a measurement, not the plan's
 * estimate. `feltRpe` is the felt half of the calibration and stays separate from
 * anything measured.
 */
export function closeSession(db: Db, input: SessionCloseInput): SessionView {
  return transition(db, input, ['active', 'paused'], 'complete', (current, now) => {
    const endedAt = input.endedAt ?? now;
    const startedAt = current.startedAt === null ? null : current.startedAt.getTime();
    const derived =
      startedAt === null ? null : roundMinutes(Math.max(0, endedAt - startedAt) / 60_000);
    return {
      endedAt: new Date(endedAt),
      durationMin: input.durationMin ?? derived,
      ...(input.feltRpe === undefined ? {} : { feltRpe: input.feltRpe }),
      ...(input.notes === undefined ? {} : { notes: input.notes }),
    };
  });
}

/**
 * Discard. `abandoned` is excluded from the slot's partial unique index, so this
 * is what frees a plan slot — and it keeps every set the session recorded, because
 * history is never deleted (§11).
 */
export function abandonSession(db: Db, input: SessionAbandonInput): SessionView {
  return transition(db, input, ['active', 'paused'], 'abandoned');
}

/** One session for a reader that has only its ref (the resume path). */
export function getSession(db: Db, ref: string): SessionView | null {
  return sessionView(db, ref);
}
