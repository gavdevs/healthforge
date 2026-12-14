// Pure workout math (FR-10) — the same functions the api services, the MCP
// tools, and the tests use. The session grid anchors on the plan's startDate;
// volume is tonnage (reps × kg) and the rep-max estimate is Epley. Nothing
// here touches the weekly engine: workouts never feed energy math (P3
// non-goal, spec §9).

import type {
  BandAttachment,
  BandOrientation,
  WorkoutPlanView,
  WorkoutSessionView,
} from '../schemas/workouts';
import { addDays, diffDays } from './dates';

/** The calendar date a planned session lands on. */
export function planSessionDate(startDate: string, weekIndex: number, dayOffset: number): string {
  return addDays(startDate, weekIndex * 7 + dayOffset);
}

/**
 * The plan week containing `today` — 0-based index into the plan's weeks.
 * Null before the plan starts or after its last week ends (a review of an
 * expired plan reports "done", not a phantom week).
 */
export function planWeekIndex(startDate: string, weeksCount: number, today: string): number | null {
  const offset = diffDays(today, startDate);
  if (offset < 0) return null;
  const week = Math.floor(offset / 7);
  return week < weeksCount ? week : null;
}

/** Epley estimated 1RM: kg × (1 + reps/30). Meaningless at kg 0. */
export function epley1RM(kg: number, reps: number): number {
  return kg * (1 + reps / 30);
}

/** Tonnage — the volume currency: Σ (reps × kg) over the sets. */
export function tonnage(sets: ReadonlyArray<{ reps: number; kg: number }>): number {
  return sets.reduce((sum, set) => sum + set.reps * set.kg, 0);
}

/**
 * The best set by Epley e1RM (ties keep the heavier set). Ties broken by kg
 * so a 1×100 kg and a 10×33.3 kg estimate pick the honest loaded one first.
 */
export function bestSetByEpley(
  sets: ReadonlyArray<{ reps: number; kg: number }>,
): { reps: number; kg: number } | null {
  let best: { reps: number; kg: number } | null = null;
  let bestE1rm = -1;
  for (const set of sets) {
    if (set.kg <= 0) continue;
    const e1rm = epley1RM(set.kg, set.reps);
    if (e1rm > bestE1rm || (e1rm === bestE1rm && best !== null && set.kg > best.kg)) {
      bestE1rm = e1rm;
      best = { reps: set.reps, kg: set.kg };
    }
  }
  return best;
}

/**
 * The highest-rep set — the display fallback for bodyweight work, where
 * there is no e1RM to rank by but the reps still deserve the chart.
 */
export function bestSetByReps(
  sets: ReadonlyArray<{ reps: number; kg: number }>,
): { reps: number; kg: number } | null {
  let best: { reps: number; kg: number } | null = null;
  for (const set of sets) {
    if (best === null || set.reps > best.reps) best = { reps: set.reps, kg: set.kg };
  }
  return best;
}

/** round(100 × done / planned); null when nothing is planned. */
export function completionPct(done: number, planned: number): number | null {
  if (planned <= 0) return null;
  return Math.round((100 * done) / planned);
}

// ---- comparable-set signature (per-set band capture) ----

/** One band's setup as comparison sees it — null orientation/attachment are
 * normalised to `unknown` for matching only; the stored value stays null. */
export interface SetupBandRef {
  equipmentId: number;
  doubled: boolean;
  orientation?: BandOrientation | null | undefined;
  attachment?: BandAttachment | null | undefined;
  spacers?: number | null | undefined;
}

/** A set's equipment section (or its absence, meaning a weight set). */
export interface SetupEquipmentRef {
  romMm?: number | null | undefined;
  stack: ReadonlyArray<SetupBandRef>;
}

/** The inputs comparability is a function of: exercise identity, set index
 * and the setup. Reps, RIR, RPE, cadence, notes and date are excluded. */
export interface ComparableSetRef {
  exerciseId?: number | null;
  name?: string | null;
  setIndex?: number | null;
  equipment?: SetupEquipmentRef | null;
}

interface NormalisedBandSetup {
  equipmentId: number;
  doubled: boolean;
  orientation: BandOrientation;
  attachment: BandAttachment;
  spacers: number | null;
}

type NormalisedSetup =
  | { kind: 'weight'; romMm: null; bands: NormalisedBandSetup[] }
  | { kind: 'band'; romMm: number | null; bands: NormalisedBandSetup[] };

function normaliseSetup(equipment: SetupEquipmentRef | null | undefined): NormalisedSetup {
  if (equipment == null) return { kind: 'weight', romMm: null, bands: [] };
  const bands = [...equipment.stack]
    // `equipmentId` is unique per stack (the schema refuses repeats), so sorting
    // by id is total — band order never changes the signature
    .sort((a, b) => a.equipmentId - b.equipmentId)
    .map((band) => ({
      equipmentId: band.equipmentId,
      doubled: band.doubled,
      orientation: band.orientation ?? 'unknown',
      attachment: band.attachment ?? 'unknown',
      spacers: band.spacers ?? null,
    }));
  return { kind: 'band', romMm: equipment.romMm ?? null, bands };
}

/**
 * The canonical setup signature: a sorted multiset of each band's
 * {equipmentId, doubled, orientation, attachment, spacers}, plus `romMm`
 * (null matching only null). A weight set (no equipment) has its own
 * signature, so it never matches a band set.
 */
export function setupSignature(equipment: SetupEquipmentRef | null | undefined): string {
  return JSON.stringify(normaliseSetup(equipment));
}

/** Names of the setup fields two setups disagree on, in a stable order. */
export function setupDifferences(
  a: SetupEquipmentRef | null | undefined,
  b: SetupEquipmentRef | null | undefined,
): string[] {
  const left = normaliseSetup(a);
  const right = normaliseSetup(b);
  if (left.kind !== right.kind) return ['loadKind'];
  if (left.kind === 'weight' || right.kind === 'weight') return [];
  const fields: string[] = [];
  if (left.romMm !== right.romMm) fields.push('romMm');
  const rightById = new Map(right.bands.map((band) => [band.equipmentId, band]));
  if (
    left.bands.length !== right.bands.length ||
    left.bands.some((band) => !rightById.has(band.equipmentId))
  ) {
    fields.push('stack');
  }
  const push = (field: string) => {
    if (!fields.includes(field)) fields.push(field);
  };
  for (const band of left.bands) {
    const other = rightById.get(band.equipmentId);
    if (other === undefined) continue;
    if (band.doubled !== other.doubled) push('doubled');
    if (band.orientation !== other.orientation) push('orientation');
    if (band.attachment !== other.attachment) push('attachment');
    if (band.spacers !== other.spacers) push('spacers');
  }
  return fields;
}

/**
 * Same exercise identity? When both sides carry an `exerciseId`, the ids
 * decide (a name is never a fallback). Otherwise the trimmed, case-folded
 * logged names must match.
 */
export function sameExerciseIdentity(
  a: Pick<ComparableSetRef, 'exerciseId' | 'name'>,
  b: Pick<ComparableSetRef, 'exerciseId' | 'name'>,
): boolean {
  if (a.exerciseId != null && b.exerciseId != null) return a.exerciseId === b.exerciseId;
  const left = a.name?.trim().toLowerCase() ?? '';
  const right = b.name?.trim().toLowerCase() ?? '';
  return left !== '' && left === right;
}

/**
 * Two sets are comparable only when exercise identity, the literal set index
 * and the full setup match. An absent `setIndex` (legacy free log) is never
 * comparable. Reps, RIR, RPE, cadence, notes and date are not inputs.
 */
export function setsComparable(a: ComparableSetRef, b: ComparableSetRef): boolean {
  if (a.setIndex == null || b.setIndex == null) return false;
  if (a.setIndex !== b.setIndex) return false;
  if (!sameExerciseIdentity(a, b)) return false;
  return setupSignature(a.equipment) === setupSignature(b.equipment);
}

/**
 * The current week's sessions, dated and flagged. `doneKeys` are the
 * "planId:weekIndex:sessionIndex" strings that already have a log; `logById`
 * attaches the fulfilling log when present.
 */
export function flattenWeek(
  plan: WorkoutPlanView,
  weekIndex: number,
  today: string,
  doneKeys: ReadonlySet<string>,
  logById: ReadonlyMap<string, WorkoutSessionView['log']> = new Map(),
): WorkoutSessionView[] {
  const week = plan.weeks[weekIndex];
  if (week === undefined) return [];
  return week.sessions.map((session, sessionIndex) => {
    const date = planSessionDate(plan.startDate, weekIndex, session.dayOffset);
    const key = sessionKey(plan.id, weekIndex, sessionIndex);
    const log = logById.get(key) ?? null;
    return {
      weekIndex,
      sessionIndex,
      date,
      title: session.title,
      exercises: session.exercises,
      done: doneKeys.has(key),
      isToday: date === today,
      due: date <= today,
      log,
    };
  });
}

/** The stable identity of a planned session inside its plan. */
export function sessionKey(planId: number, weekIndex: number, sessionIndex: number): string {
  return `${planId}:${weekIndex}:${sessionIndex}`;
}

// ---- the honest-duration rule (rebuild §5.4) ----
//
// A duration is printed only if it can be defended, and there are exactly three
// cases: MEASURED (a median over the owner's own sessions of that kind, and only
// with enough of them to be a median), ESTIMATED from the prescription (set
// count × 2.5 min, rounded to the nearest five, and the surface prefixes it
// `est.`), or ABSENT (null — the row prints an em dash and still opens). Zero is
// never a duration, and neither is a bare number with no basis: a session that
// never recorded one returns null.

/** Below this many sessions there is no median worth printing — only `est.` */
export const MEASURED_DURATION_MIN_SESSIONS = 3;

/** The median is taken over the most recent N of that kind of session. */
export const MEASURED_DURATION_WINDOW = 10;

/** The plan's own estimate rate: a set is worth two and a half minutes. */
export const MINUTES_PER_SET = 2.5;

/**
 * The measured duration for one kind of session: the median of the most recent
 * `MEASURED_DURATION_WINDOW` recorded durations, and null until there are
 * `MEASURED_DURATION_MIN_SESSIONS` of them. Rounded to whole minutes — a
 * duration is read at a glance, not audited.
 */
export function medianDurationMin(values: ReadonlyArray<number>): number | null {
  if (values.length < MEASURED_DURATION_MIN_SESSIONS) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length % 2 === 1) return Math.round(sorted[(sorted.length - 1) / 2] ?? 0);
  const upper = sorted[sorted.length / 2] ?? 0;
  const lower = sorted[sorted.length / 2 - 1] ?? 0;
  return Math.round((lower + upper) / 2);
}

/**
 * The prescription's estimate for a session of `sets` sets: sets × 2.5 min
 * rounded to the nearest five, floored at five. Null when there is no
 * prescription at all — an estimate needs a set count, and a door with no plan
 * has none.
 */
export function estimatedDurationMin(sets: number | null): number | null {
  if (sets === null || !Number.isFinite(sets) || sets <= 0) return null;
  return Math.max(5, Math.round((sets * MINUTES_PER_SET) / 5) * 5);
}

/**
 * Completion for the plan week containing today: planned = sessions of that
 * week with computed date <= today (a future session is not yet missed);
 * done = those with a log. One definition shared by the web view and the
 * weekly summary's workouts block.
 */
export function weekCompletion(sessions: ReadonlyArray<WorkoutSessionView>): {
  planned: number;
  done: number;
  pct: number | null;
} {
  const due = sessions.filter((s) => s.due);
  const done = due.filter((s) => s.done).length;
  return { planned: due.length, done, pct: completionPct(done, due.length) };
}
