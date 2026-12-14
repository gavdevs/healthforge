// Additive backfill of the normalized workout session tree (migration 0017)
// from `workout_logs` — docs/plans/workouts-rebuild.md §8.5.
//
// One session per log, one exercise slot per JSON exercise, one set row per
// JSON set, one band row per stack entry. `workout_logs` is READ ONLY here: no
// UPDATE, no DELETE, no rename anywhere in this module, so rolling the rebuild
// back is "delete the new rows" and nothing else. `legacy_log_id` links each
// migrated session to its row, and `ref = 'legacy:<id>'` makes the link visible
// on the resume path too.
//
// Idempotent by construction: a log whose session already exists (by
// `legacy_log_id` or by that ref) is skipped whole, and each log's four inserts
// run inside one transaction, so a session row can never exist without its
// children. Re-running changes nothing — that is proof 5 of §8.5.
//
// Two source-shape notes, both deliberate:
//
//   • The old JSON stored `kg: 0` on a band set, meaning "no mass recorded".
//     A set is one kind of load, so a band set is stored with `kg = NULL` and
//     its stack in `workout_set_bands`; `kg = 0` is kept only for a mass set
//     that genuinely recorded bodyweight. The digest below normalises the old
//     zero the same way, so the two sides are compared like for like.
//   • `meanForceN`/`volumeJ` in the old JSON are the P18 linear-spec snapshot.
//     They are NOT copied: §8.5 says the force interval is recomputed from the
//     current model (neo-Hookean v1, migration 0016), and the recomputed
//     interval lives in `force_lo_n`/`force_hi_n`/`work_j` with `force_method`
//     naming the model it came from.
//
// One more shape note, from §13 (owner iteration 2026-12-14 (b)), which 0018
// applies to the tables: the setup is stack-level, so each stack entry's
// `doubled`/`orientation`/`attachment`/`spacers` is hoisted onto the set when
// every stored band agrees. When they disagree the set keeps `setup_variance = 1`
// and every entry's setup verbatim in `legacy_band_setup` — nothing is rounded
// away, and the force interval stored on the row is untouched. `hoistSetup()`
// below is that rule, and migration 0018's SQL hoist implements the same rule for
// sets that were already migrated when it ran; the two are cross-checked in
// `migrations.test.ts`.

import {
  BAND_FORCE_MODEL,
  type BandForceBand,
  bandForceAt,
  type ForceStackBand,
  NEWTONS_PER_LBF,
  setWork,
  strokeLambdas,
} from '@healthforge/shared/utils';

import type { Db } from './client';

/** Canonical-unit conversions. mm is the stored length, N the stored force, J the stored work. */
const MM_PER_IN = 25.4;
const JOULES_PER_IN_LBF = 0.0254 * NEWTONS_PER_LBF;

/** The prefix that marks a session as migrated rather than opened on a device. */
export const LEGACY_REF_PREFIX = 'legacy:';

/**
 * Why a set has — or has not — a force interval. `complete` means the model ran;
 * the others name the missing piece, so "no estimate" is never silent.
 */
export type ForceBasis = 'complete' | 'rom_missing' | 'spec_missing' | 'model_missing';

/** What one backfill run did. A second run reports zero inserts and every log skipped. */
export interface MigrateWorkoutLogsResult {
  /** workout_logs rows seen */
  logs: number;
  /** logs already migrated (their session existed) */
  skipped: number;
  inserted: {
    sessions: number;
    exercises: number;
    sets: number;
    bands: number;
    /** attachment rows written at position 0 for a set whose bands agreed */
    attachments: number;
  };
  /**
   * Sets whose per-band setup disagreed, so the hoist could not speak for the
   * whole stack: each keeps `setup_variance = 1` and its entries' setup in
   * `legacy_band_setup`. Zero on the owner's database — every one of his stacks
   * agrees — and a nonzero count here is the audit line for "read the JSON".
   */
  varianceSets: number;
  /**
   * Stack entries that could not be stored because their equipment row no
   * longer exists — `workout_set_bands.equipment_id` has nothing to point at, so
   * the entry is reported here and the set reads `spec_missing` rather than
   * being silently renumbered. Zero on the owner's database.
   */
  droppedBandEntries: number;
  /** band sets per resolved basis — the audit line for "no estimate" */
  forceBasis: Record<ForceBasis, number>;
}

/** One stack entry's setup as it will be stored — the input to the §13 hoist. */
interface BandSetupInput {
  equipmentId: number;
  doubled: boolean;
  orientation: string | null;
  attachment: string | null;
  spacers: number | null;
}

/** A legacy stack's per-band setup, resolved to the set level (§13). */
export interface HoistedSetup {
  /** 1 = the whole stack is doubled; 0 when they disagreed or none was */
  doubled: 0 | 1;
  orientation: string | null;
  spacers: number | null;
  /** the single attachment to write at position 0 — null unless all bands named one */
  attachment: string | null;
  /** 1 = at least one field disagreed, so `legacyBandSetup` is the truth */
  setupVariance: 0 | 1;
  /** every stored band's setup, verbatim and in position order; null unless varianced */
  legacyBandSetup: string | null;
}

/**
 * The §13 hoist: setup is entered once per set, so a legacy stack's per-band
 * values move up when every stored band agrees on them.
 *
 * Agreement is strict and field by field: a null is a value, so one band
 * recording `longways` beside another recording nothing is a disagreement, not
 * a licence to infer. Fields that agree are hoisted even on a varianced set;
 * the ones that disagree are left null on the set (except `doubled`, which has a
 * NOT NULL default of 0) and preserved in `legacyBandSetup` — the JSON that
 * `setup_variance = 1` points at.
 *
 * Migration 0018 implements the same rule in SQL for sets that were already
 * migrated when it ran; see `migrations.test.ts` for the cross-check.
 */
export function hoistSetup(entries: ReadonlyArray<BandSetupInput>): HoistedSetup {
  const empty: HoistedSetup = {
    doubled: 0,
    orientation: null,
    spacers: null,
    attachment: null,
    setupVariance: 0,
    legacyBandSetup: null,
  };
  const first = entries[0];
  if (first === undefined) return empty;

  const agrees = <K extends keyof BandSetupInput>(key: K): boolean =>
    entries.every((entry) => entry[key] === first[key]);
  const doubledAgrees = agrees('doubled');
  const orientationAgrees = agrees('orientation');
  const spacersAgrees = agrees('spacers');
  const attachmentAgrees = agrees('attachment');
  const variance = !doubledAgrees || !orientationAgrees || !spacersAgrees || !attachmentAgrees;

  return {
    doubled: doubledAgrees && first.doubled ? 1 : 0,
    orientation: orientationAgrees ? first.orientation : null,
    spacers: spacersAgrees ? first.spacers : null,
    attachment: attachmentAgrees ? first.attachment : null,
    setupVariance: variance ? 1 : 0,
    // The stored 0/1 integer and the column order match 0018's `json_object(...)`
    // byte for byte, so the JSON is the same whichever path wrote it.
    legacyBandSetup: variance
      ? JSON.stringify(
          entries.map((entry) => ({
            equipmentId: entry.equipmentId,
            doubled: entry.doubled ? 1 : 0,
            orientation: entry.orientation,
            attachment: entry.attachment,
            spacers: entry.spacers,
          })),
        )
      : null,
  };
}

/** One stack entry as the old JSON stored it. */
interface LegacyStackItem {
  equipmentId: number;
  doubled?: boolean | null;
  orientation?: string | null;
  attachment?: string | null;
  spacers?: number | null;
}

/** One set as the old JSON stored it (`LoggedSet`, tolerant for older rows). */
interface LegacySet {
  setIndex?: number | null;
  reps: number;
  kg: number;
  rpe?: number | null;
  rir?: number | null;
  cadence?: { downS?: number | null; pauseS?: number | null; upS?: number | null } | null;
  equipment?: { stack?: LegacyStackItem[]; romMm?: number | null } | null;
}

interface LegacyExercise {
  exerciseIndex?: number | null;
  name: string;
  exerciseId?: number | null;
  sets: LegacySet[];
}

interface LegacyLogRow {
  id: number;
  profile_id: number;
  date: string;
  plan_id: number | null;
  week_index: number | null;
  session_index: number | null;
  session_title: string;
  exercises: string;
  duration_min: number | null;
  notes: string | null;
  health_session_id: number | null;
  created_at: number | Date;
  updated_at: number | Date;
}

/** The equipment columns the force model needs, as stored by 0016. */
interface BandRow {
  id: number;
  kind: string;
  stiffness_lbf: number | null;
  lambda_hi: number | null;
  lambda_lo: number | null;
  length_in: number | null;
}

/** A stack entry resolved against the equipment table, ready to be stored. */
interface ResolvedBand {
  equipmentId: number;
  /** feeds the force interval (a doubled band counts twice) and the §13 hoist */
  doubled: boolean;
  /** per-band setup from the legacy JSON: the hoist's input, not a stored column */
  orientation: string | null;
  attachment: string | null;
  spacers: number | null;
  /** the calibrated curve, or null when the row exists but carries no model */
  band: BandForceBand | null;
}

/** The force snapshot one band set stores. */
interface ForceSnapshot {
  forceLoN: number | null;
  forceHiN: number | null;
  workJ: number | null;
  lambdaLo: number | null;
  lambdaHi: number | null;
  forceMethod: string | null;
  forceBasis: ForceBasis;
  computedAt: number | null;
}

function asMs(value: number | Date): number {
  return typeof value === 'number' ? value : value.getTime();
}

/**
 * Parse a JSON column that better-sqlite3 hands back as text (drizzle may hand
 * back the decoded value). A malformed legacy row is refused loudly — a
 * half-understood history is worse than a stopped migration.
 */
function parseExercises(raw: unknown, logId: number): LegacyExercise[] {
  const value = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
  if (!Array.isArray(value)) {
    throw new Error(`workout_logs ${logId}: exercises is not an array — refusing to guess`);
  }
  return value as LegacyExercise[];
}

/** A band the model can run on: calibrated C, the ceiling ratio and a rest length. */
function modelledBand(row: BandRow): BandForceBand | null {
  if (row.kind !== 'band') return null;
  const { stiffness_lbf: stiffnessLbf, lambda_hi: lambdaHi, lambda_lo: lambdaLo } = row;
  const { length_in: restLengthIn } = row;
  if (stiffnessLbf == null || lambdaHi == null || lambdaLo == null || restLengthIn == null) {
    return null;
  }
  return { stiffnessLbf, lambdaHi, lambdaLo, restLengthIn };
}

/**
 * Resolve a stack against the equipment table. An entry whose row no longer
 * exists cannot be stored at all — `workout_set_bands.equipment_id` references a
 * real row, so there is nothing to point at — and is reported as `dropped`
 * instead of being silently renumbered or guessed at. An entry whose row exists
 * but carries no calibrated curve is kept (the load is a fact) and only the
 * estimate is withheld.
 */
function resolveStack(
  stack: ReadonlyArray<LegacyStackItem>,
  bandsById: ReadonlyMap<number, BandRow>,
): { entries: ResolvedBand[]; dropped: number } {
  const entries: ResolvedBand[] = [];
  let dropped = 0;
  for (const item of stack) {
    const row = bandsById.get(item.equipmentId);
    if (row === undefined) {
      dropped += 1;
      continue;
    }
    entries.push({
      equipmentId: item.equipmentId,
      doubled: item.doubled === true,
      orientation: item.orientation ?? null,
      attachment: item.attachment ?? null,
      spacers: item.spacers ?? null,
      band: modelledBand(row),
    });
  }
  return { entries, dropped };
}

/**
 * The interval a stack sweeps at `romMm`, recomputed from the current model.
 *
 * The interval is taken the way the equipment read takes it: each band's stroke
 * top is its own calibrated ceiling (λ_hi) and its bottom sits `romIn / L0` of λ
 * earlier, so a short ROM reads a higher bottom force than the published range's
 * minimum. Doubled bands count twice. `lambdaLo`/`lambdaHi` store the bracket of
 * that window across the stack (identical bands give identical ratios).
 *
 * Basis precedence, most fundamental gap first: a stack entry that is not in the
 * equipment table (`spec_missing`) or carries no calibrated curve
 * (`model_missing`) means the model cannot even be attempted; only then does a
 * missing ROM (`rom_missing`) explain the null. A missing basis is a null, never
 * a zero.
 */
function computeForce(
  entries: ReadonlyArray<ResolvedBand>,
  romMm: number | null | undefined,
  now: number,
): ForceSnapshot {
  const empty: ForceSnapshot = {
    forceLoN: null,
    forceHiN: null,
    workJ: null,
    lambdaLo: null,
    lambdaHi: null,
    forceMethod: null,
    forceBasis: 'complete',
    computedAt: null,
  };

  const modelled: ResolvedBand[] = [];
  let missingModel = false;
  for (const entry of entries) {
    if (entry.band === null) missingModel = true;
    else modelled.push(entry);
  }
  if (entries.length === 0) return { ...empty, forceBasis: 'spec_missing' };
  if (missingModel) return { ...empty, forceBasis: 'model_missing' };
  if (romMm == null || !(romMm > 0)) return { ...empty, forceBasis: 'rom_missing' };

  const romIn = romMm / MM_PER_IN;
  let forceLoLbf = 0;
  let forceHiLbf = 0;
  let lambdaLo = Number.POSITIVE_INFINITY;
  let lambdaHi = Number.NEGATIVE_INFINITY;
  const workStack: ForceStackBand[] = [];
  for (const entry of modelled) {
    // `modelled` holds only entries with a curve; the null case returned above
    const band = entry.band as BandForceBand;
    const { bottom, top } = strokeLambdas(band, romIn);
    const copies = entry.doubled ? 2 : 1;
    forceLoLbf += bandForceAt(band, bottom) * copies;
    forceHiLbf += bandForceAt(band, top) * copies;
    lambdaLo = Math.min(lambdaLo, bottom);
    lambdaHi = Math.max(lambdaHi, top);
    workStack.push({ band, doubled: entry.doubled });
  }

  return {
    forceLoN: forceLoLbf * NEWTONS_PER_LBF,
    forceHiN: forceHiLbf * NEWTONS_PER_LBF,
    workJ: setWork(workStack, romIn, 1) * JOULES_PER_IN_LBF,
    lambdaLo,
    lambdaHi,
    forceMethod: BAND_FORCE_MODEL,
    forceBasis: 'complete',
    computedAt: now,
  };
}

/**
 * Migrate every legacy log that has not been migrated yet.
 *
 * `now` is injected so a test can assert `computed_at` rather than race the
 * clock. Returns what it did — never a boolean: the caller (and the card's
 * verdict) needs the counts.
 */
export function migrateWorkoutLogs(db: Db, now: number = Date.now()): MigrateWorkoutLogsResult {
  const sqlite = db.$client;
  const logs = sqlite
    .prepare(
      `SELECT id, profile_id, date, plan_id, week_index, session_index, session_title,
              exercises, duration_min, notes, health_session_id, created_at, updated_at
         FROM workout_logs
        ORDER BY id`,
    )
    .all() as LegacyLogRow[];

  const bandsById = new Map<number, BandRow>(
    (
      sqlite
        .prepare('SELECT id, kind, stiffness_lbf, lambda_hi, lambda_lo, length_in FROM equipment')
        .all() as BandRow[]
    ).map((row) => [row.id, row]),
  );

  const result: MigrateWorkoutLogsResult = {
    logs: logs.length,
    skipped: 0,
    inserted: { sessions: 0, exercises: 0, sets: 0, bands: 0, attachments: 0 },
    varianceSets: 0,
    droppedBandEntries: 0,
    forceBasis: { complete: 0, rom_missing: 0, spec_missing: 0, model_missing: 0 },
  };

  const sessionExists = sqlite.prepare(
    'SELECT id FROM workout_sessions WHERE legacy_log_id = ? OR ref = ? LIMIT 1',
  );
  const insertSession = sqlite.prepare(
    `INSERT INTO workout_sessions
       (profile_id, ref, date, plan_id, week_index, session_index, title, status, version,
        duration_min, notes, health_session_id, legacy_log_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'complete', 0, ?, ?, ?, ?, ?, ?)`,
  );
  const insertExercise = sqlite.prepare(
    `INSERT INTO workout_session_exercises (session_id, position, exercise_id, name)
     VALUES (?, ?, ?, ?)`,
  );
  // Named parameters: 28 columns is past the width where a positional list can be
  // read against the row it builds, and a misaligned setup column would be silent.
  const insertSet = sqlite.prepare(
    `INSERT INTO workout_sets
       (session_exercise_id, position, state, reps, kg, rir, rpe,
        doubled, orientation, spacers, platform_id, rope_loops, setup_variance, legacy_band_setup,
        cadence_down_s, cadence_pause_s, cadence_up_s, rom_mm,
        force_lo_n, force_hi_n, work_j, lambda_lo, lambda_hi, force_method, force_basis,
        computed_at, created_at, updated_at)
     VALUES
       (@sessionExerciseId, @position, 'logged', @reps, @kg, @rir, @rpe,
        @doubled, @orientation, @spacers, @platformId, @ropeLoops, @setupVariance, @legacyBandSetup,
        @cadenceDownS, @cadencePauseS, @cadenceUpS, @romMm,
        @forceLoN, @forceHiN, @workJ, @lambdaLo, @lambdaHi, @forceMethod, @forceBasis,
        @computedAt, @createdAt, @updatedAt)`,
  );
  const insertBand = sqlite.prepare(
    'INSERT INTO workout_set_bands (set_id, position, equipment_id) VALUES (?, ?, ?)',
  );
  const insertAttachment = sqlite.prepare(
    `INSERT INTO workout_set_attachments (set_id, position, attachment, equipment_id, label)
     VALUES (?, 0, ?, NULL, NULL)`,
  );

  /** One log, one transaction: a session can never exist without its children. */
  const migrateOne = sqlite.transaction((log: LegacyLogRow) => {
    const createdAt = asMs(log.created_at);
    const ref = `${LEGACY_REF_PREFIX}${log.id}`;
    if (sessionExists.get(log.id, ref) !== undefined) {
      result.skipped += 1;
      return;
    }

    const sessionId = Number(
      insertSession.run(
        log.profile_id,
        ref,
        log.date,
        log.plan_id,
        log.week_index,
        log.session_index,
        log.session_title,
        log.duration_min,
        log.notes,
        log.health_session_id,
        log.id,
        createdAt,
        asMs(log.updated_at),
      ).lastInsertRowid,
    );
    result.inserted.sessions += 1;

    const exercises = parseExercises(log.exercises, log.id);
    for (const [exerciseArrayIndex, exercise] of exercises.entries()) {
      const position = exercise.exerciseIndex ?? exerciseArrayIndex;
      const exerciseId = Number(
        insertExercise.run(sessionId, position, exercise.exerciseId ?? null, exercise.name)
          .lastInsertRowid,
      );
      result.inserted.exercises += 1;

      for (const [setArrayIndex, set] of (exercise.sets ?? []).entries()) {
        const setPosition = set.setIndex ?? setArrayIndex;
        const stack = set.equipment?.stack ?? [];
        const isBandSet = stack.length > 0;
        const resolved = isBandSet ? resolveStack(stack, bandsById) : null;
        const force =
          resolved === null ? null : computeForce(resolved.entries, set.equipment?.romMm, now);
        if (resolved !== null && resolved.dropped > 0) {
          result.droppedBandEntries += resolved.dropped;
        }
        const hoist = resolved === null ? null : hoistSetup(resolved.entries);
        if (hoist !== null && hoist.setupVariance === 1) result.varianceSets += 1;
        const workJ = force === null || force.workJ === null ? null : force.workJ * set.reps;

        const setId = Number(
          insertSet.run({
            sessionExerciseId: exerciseId,
            position: setPosition,
            reps: set.reps,
            // one kind of load: a band set records no mass, a mass set keeps its own value
            kg: isBandSet ? null : set.kg,
            rir: set.rir ?? null,
            rpe: set.rpe ?? null,
            // §13: the setup is the set's, hoisted from the stack (0018 drops the per-band columns)
            doubled: hoist?.doubled ?? 0,
            orientation: hoist?.orientation ?? null,
            spacers: hoist?.spacers ?? null,
            // the legacy JSON recorded neither a platform nor rope loops: null, not a guess
            platformId: null,
            ropeLoops: null,
            setupVariance: hoist?.setupVariance ?? 0,
            legacyBandSetup: hoist?.legacyBandSetup ?? null,
            cadenceDownS: set.cadence?.downS ?? null,
            cadencePauseS: set.cadence?.pauseS ?? null,
            cadenceUpS: set.cadence?.upS ?? null,
            romMm: set.equipment?.romMm ?? null,
            forceLoN: force?.forceLoN ?? null,
            forceHiN: force?.forceHiN ?? null,
            workJ,
            lambdaLo: force?.lambdaLo ?? null,
            lambdaHi: force?.lambdaHi ?? null,
            forceMethod: force?.forceMethod ?? null,
            forceBasis: force?.forceBasis ?? null,
            computedAt: force?.computedAt ?? null,
            createdAt,
            updatedAt: asMs(log.updated_at),
          }).lastInsertRowid,
        );
        result.inserted.sets += 1;
        if (force !== null) result.forceBasis[force.forceBasis] += 1;

        for (const [bandIndex, band] of (resolved?.entries ?? []).entries()) {
          insertBand.run(setId, bandIndex, band.equipmentId);
          result.inserted.bands += 1;
        }
        // A set whose bands all named the same attachment gains that one row. A
        // disagreement writes none: the ordered list would have to invent a choice,
        // and the per-band answer lives in `legacy_band_setup` where the flag says
        // to look. New sets can add a second attachment; migrated ones keep what
        // the owner actually recorded.
        if (hoist?.attachment != null) {
          insertAttachment.run(setId, hoist.attachment);
          result.inserted.attachments += 1;
        }
      }
    }
  });

  for (const log of logs) migrateOne(log);
  return result;
}

// ---- the §8.5 proof-4 digest ----

/** How one set reads as a single comparable line, on both sides of the migration. */
interface DigestParts {
  date: string;
  title: string;
  exerciseName: string;
  position: number;
  reps: number | null;
  kg: number | null;
  rir: number | null;
  romMm: number | null;
  bandTuple: string;
}

function digestLine(parts: DigestParts): string {
  const field = (value: string | number | null): string =>
    value === null ? 'null' : String(value);
  return [
    parts.date,
    parts.title,
    parts.exerciseName,
    field(parts.position),
    field(parts.reps),
    field(parts.kg),
    field(parts.rir),
    field(parts.romMm),
    parts.bandTuple,
  ].join('|');
}

/** A stack as a sorted `equipmentId:doubled` tuple — order-independent, exact. */
function bandTuple(entries: ReadonlyArray<{ equipmentId: number; doubled: boolean }>): string {
  return entries
    .map((entry) => `${entry.equipmentId}:${entry.doubled ? 1 : 0}`)
    .sort()
    .join(',');
}

/**
 * The digest of what `workout_logs` holds: one sorted line per set object.
 *
 * `kg` is normalised the way the tables store it — a set carrying a band stack
 * has no mass, so the old `kg: 0` reads as null on this side too. Nothing else
 * is altered: reps, rir, ROM and the band tuple are compared verbatim.
 */
export function legacySetDigest(db: Db): string[] {
  const rows = db.$client
    .prepare('SELECT id, date, session_title, exercises FROM workout_logs ORDER BY id')
    .all() as Array<{ id: number; date: string; session_title: string; exercises: string }>;
  const lines: string[] = [];
  for (const row of rows) {
    for (const [exerciseArrayIndex, exercise] of parseExercises(row.exercises, row.id).entries()) {
      const position = exercise.exerciseIndex ?? exerciseArrayIndex;
      for (const [setArrayIndex, set] of (exercise.sets ?? []).entries()) {
        const stack = set.equipment?.stack ?? [];
        lines.push(
          digestLine({
            date: row.date,
            title: row.session_title,
            exerciseName: exercise.name,
            position: set.setIndex ?? setArrayIndex,
            reps: set.reps,
            kg: stack.length > 0 ? null : set.kg,
            rir: set.rir ?? null,
            romMm: set.equipment?.romMm ?? null,
            bandTuple: bandTuple(
              stack.map((item) => ({
                equipmentId: item.equipmentId,
                doubled: item.doubled === true,
              })),
            ),
          }),
        );
      }
    }
  }
  return lines.sort();
}

/**
 * The same digest, read from the migrated tables (legacy sessions only).
 *
 * `doubled` moved from the band row to the set (0018), so a set whose bands
 * disagreed takes its per-band bits back from `legacy_band_setup` — the digest is
 * there to prove a logged set did not change meaning, and a varianced stack is
 * exactly where a set-level bit would quietly do that.
 */
export function migratedSetDigest(db: Db): string[] {
  const rows = db.$client
    .prepare(
      `SELECT s.date                     AS date,
              s.title                    AS title,
              e.name                     AS exercise_name,
              e.position                 AS exercise_position,
              t.position                 AS set_position,
              t.reps                     AS reps,
              t.kg                       AS kg,
              t.rir                      AS rir,
              t.rom_mm                   AS rom_mm,
              t.doubled                  AS doubled,
              t.setup_variance           AS setup_variance,
              t.legacy_band_setup        AS legacy_band_setup,
              t.id                       AS set_id
         FROM workout_sessions s
         JOIN workout_session_exercises e ON e.session_id = s.id
         JOIN workout_sets t              ON t.session_exercise_id = e.id
        WHERE s.legacy_log_id IS NOT NULL`,
    )
    .all() as Array<{
    date: string;
    title: string;
    exercise_name: string;
    exercise_position: number;
    set_position: number;
    reps: number | null;
    kg: number | null;
    rir: number | null;
    rom_mm: number | null;
    doubled: number;
    setup_variance: number;
    legacy_band_setup: string | null;
    set_id: number;
  }>;
  const bandsStmt = db.$client.prepare(
    'SELECT equipment_id, position FROM workout_set_bands WHERE set_id = ? ORDER BY position',
  );
  return rows
    .map((row) => {
      const legacyDoubled = perBandDoubled(row.setup_variance, row.legacy_band_setup);
      return digestLine({
        date: row.date,
        title: row.title,
        exerciseName: row.exercise_name,
        position: row.set_position,
        reps: row.reps,
        kg: row.kg,
        rir: row.rir,
        romMm: row.rom_mm,
        bandTuple: bandTuple(
          (bandsStmt.all(row.set_id) as Array<{ equipment_id: number }>).map((band) => ({
            equipmentId: band.equipment_id,
            doubled: legacyDoubled?.get(band.equipment_id) ?? row.doubled === 1,
          })),
        ),
      });
    })
    .sort();
}

/** A varianced set's per-band doubling, read back out of its legacy JSON. */
function perBandDoubled(
  setupVariance: number,
  legacyBandSetup: string | null,
): Map<number, boolean> | null {
  if (setupVariance !== 1 || legacyBandSetup === null) return null;
  const entries = JSON.parse(legacyBandSetup) as Array<{ equipmentId: number; doubled: number }>;
  return new Map(entries.map((entry) => [entry.equipmentId, entry.doubled === 1]));
}
