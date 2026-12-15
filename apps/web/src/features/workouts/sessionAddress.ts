// One address for a set inside a session, and the only place the session screen
// and the set screen agree on what "$position" means
// (`docs/plans/workouts-rebuild.md` §5, §5.2, §5.1's `set 3 of 18`).
//
// The data model addresses a set by two numbers — the exercise slot's position
// and the set's position inside that slot — because that is what the write path
// keys on (`(session_exercise_id, position)`, §8.4). The *address* the rebuild
// gives a set on screen is one number: the plan counts sets through the whole
// session ("set 3 of 18" on Today's resume row, "Upper A · set 3" on the set
// screen's title), and a route needs one segment it can round-trip.
//
// So a session's sets are flattened in reading order — exercise slot ascending,
// then set position ascending — and `flat` is that index. It is stable for the
// session's lifetime: positions never change (§8.3.6), and a set that is added
// later appends rather than shifting, because a slot's sets are ordered by their
// own stored position.
//
// Nothing here invents a row: a set that the server did not return does not
// exist, and a flat position past the end is null rather than a blank set.

import type {
  WorkoutExerciseView,
  WorkoutSessionTreeView,
  WorkoutSetView,
} from '@healthforge/shared/schemas';

/** A set's two coordinates plus its one-number address in the session. */
export interface SessionSetRef {
  /** the exercise slot's position (§8.2) */
  exercisePosition: number;
  /** the set's position inside that slot */
  setPosition: number;
  /** 0-based position in reading order across the whole session */
  flat: number;
}

/** A set with the slot it belongs to — what the set screen needs to render. */
export interface SessionSetSlot {
  ref: SessionSetRef;
  exercise: WorkoutExerciseView;
  set: WorkoutSetView;
}

/**
 * Every set of the session, in reading order, with its flat address.
 *
 * The read returns exercises and sets already ordered by position; this sorts
 * defensively anyway, because a flat address that depends on query order would
 * silently move under a caller the day the SQL changes.
 */
export function sessionSets(session: WorkoutSessionTreeView): SessionSetRef[] {
  const sets: SessionSetRef[] = [];
  const exercises = [...session.exercises].sort((a, b) => a.position - b.position);
  for (const exercise of exercises) {
    for (const set of [...exercise.sets].sort((a, b) => a.position - b.position)) {
      sets.push({
        exercisePosition: exercise.position,
        setPosition: set.position,
        flat: sets.length,
      });
    }
  }
  return sets;
}

/** The exercise slot and set row at a flat address, or null when there is no such set. */
export function setAtFlat(session: WorkoutSessionTreeView, flat: number): SessionSetSlot | null {
  if (!Number.isInteger(flat) || flat < 0) return null;
  const index = sessionSets(session)[flat];
  if (index === undefined) return null;
  const exercise = session.exercises.find((slot) => slot.position === index.exercisePosition);
  if (exercise === undefined) return null;
  const set = exercise.sets.find((row) => row.position === index.setPosition);
  if (set === undefined) return null;
  return { ref: index, exercise, set };
}

/** The flat address of one set, or null when the session has no such row. */
export function flatOf(
  session: WorkoutSessionTreeView,
  exercisePosition: number,
  setPosition: number,
): number | null {
  const found = sessionSets(session).find(
    (index) => index.exercisePosition === exercisePosition && index.setPosition === setPosition,
  );
  return found === undefined ? null : found.flat;
}

/**
 * The flat address of the set the server says is next (§5.2's NEXT marker).
 * Null when the session has nothing left to log — every set has a recorded
 * state — which is what the session screen's close block keys off.
 */
export function nextFlat(session: WorkoutSessionTreeView): number | null {
  if (session.next === null) return null;
  return flatOf(session, session.next.exercisePosition, session.next.setPosition);
}

/** `set 3 of 18` — the flat address as the plan prints it (§5.1's resume row). */
export function setOrdinal(session: WorkoutSessionTreeView, flat: number): string {
  return `set ${flat + 1} of ${sessionSets(session).length}`;
}

/**
 * The set logged just before this address, in the same exercise slot — what a
 * pending set opens with (§6's "form with last-used values").
 *
 * Deliberately scoped to the slot: a different movement usually has a different
 * stack, and copying one across would put a load on a set that the owner never
 * chose. It walks backwards by stored position and takes the first set that
 * actually recorded something (`logged`, not `skipped`), so a skipped row in the
 * middle does not blank the form.
 */
export function previousLoggedSet(
  session: WorkoutSessionTreeView | null,
  flat: number,
): WorkoutSetView | null {
  if (session === null) return null;
  const slot = setAtFlat(session, flat);
  if (slot === null) return null;
  const earlier = slot.exercise.sets
    .filter((row) => row.position < slot.set.position && row.state === 'logged')
    .sort((a, b) => b.position - a.position);
  return earlier[0] ?? null;
}
