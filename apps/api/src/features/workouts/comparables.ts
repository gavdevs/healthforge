// Exact-setup comparable sets, read from the 0017/0018 tables
// (docs/plans/workouts-rebuild.md §8.3, tasks 6.2).
//
// The rule is the one the per-set capture card established and the rebuild keeps:
// a match needs the SAME exercise, the SAME literal set position and the SAME
// setup — never a looser rig, another index, or the exercise's whole history.
// What changed with §13 (owner iteration 2026-12-14 (b)) is where the setup
// lives: `doubled`, `orientation`, `spacers`, `platformId` and `ropeLoops` are
// one object per SET rather than per band, and the attachments are an ordered
// list ("bar + door anchor" is two rows). So the signature is:
//
//   { kind, romMm, doubled, orientation, spacers, platformId, ropeLoops,
//     bands: sorted equipment ids, attachments: sorted tokens }
//
// Two decisions worth naming, because a reader will ask:
//   • the band ORDER is not part of the signature (a stack's order is reading
//     order, not a different rig) — the ids are compared as a multiset, exactly
//     as the pre-rebuild signature did;
//   • an attachment's catalog `equipmentId` is NOT a comparability input. The
//     token is the vocabulary the owner's rig is described in; requiring the id
//     would make a recall fail for a caller that names the implement without its
//     row id. Cadence is not a comparability input either (it never was).
//
// Matches are returned in the session read's own shape (`WorkoutSetView`'s
// fields, flattened), assembled from `sessionByRef` so there is one view builder
// rather than a second, slightly different one here.

import type { WorkoutSetView } from '@healthforge/shared/schemas';

import type { Db } from '../../db/client';
import { sessionByRef } from './session-reads';

/** One stored set's comparability signature — the whole rig, nothing else. */
export interface SetSignature {
  kind: 'weight' | 'band';
  romMm: number | null;
  doubled: boolean;
  orientation: string | null;
  spacers: number | null;
  platformId: number | null;
  ropeLoops: number | null;
  /** sorted: stack order is reading order, not a different rig */
  bands: number[];
  /** sorted: `bar` or `other:<the owner's words>` */
  attachments: string[];
}

/** One exact-setup match, newest first, in the session read's own vocabulary. */
export interface WorkoutComparableMatch {
  date: string;
  sessionRef: string;
  sessionTitle: string;
  setPosition: number;
  reps: number | null;
  kg: number | null;
  rir: number | null;
  rpe: number | null;
  romMm: number | null;
  setup: WorkoutSetView['setup'];
  attachments: WorkoutSetView['attachments'];
  bands: WorkoutSetView['bands'];
  /** the load in words ("White + Yellow single") — null on a mass set */
  bandSummary: string | null;
  /** the rig in words ("bar + door anchor") — null when the set recorded none */
  attachmentSummary: string | null;
  force: WorkoutSetView['force'];
  forceBasis: WorkoutSetView['forceBasis'];
}

/** The newest same-position attempt whose rig is not the requested one. */
export interface WorkoutComparableCandidate {
  date: string;
  sessionRef: string;
  sessionTitle: string;
  setPosition: number;
  bandSummary: string | null;
  attachmentSummary: string | null;
  differingFields: string[];
}

export interface WorkoutComparableAnswer {
  setIndex: number;
  /** the rig compared, in words: the caller's, or the newest stored attempt's */
  comparedSetup: SetSignature | null;
  comparedFrom: 'query' | 'newest' | 'none';
  matches: WorkoutComparableMatch[];
  none: {
    message: string;
    differingFields: string[];
    candidate: WorkoutComparableCandidate | null;
  } | null;
}

interface CandidateRow {
  set_id: number;
  ref: string;
  date: string;
  title: string;
  set_position: number;
  exercise_position: number;
}

interface SetSignatureRow {
  doubled: number;
  orientation: string | null;
  spacers: number | null;
  platform_id: number | null;
  rope_loops: number | null;
  rom_mm: number | null;
}

/** The loose rig a caller states: one setup, an identity stack, ordered attachments. */
export interface RigInput {
  setup?:
    | {
        doubled?: boolean | undefined;
        orientation?: string | null | undefined;
        spacers?: number | null | undefined;
        platformId?: number | null | undefined;
        ropeLoops?: number | null | undefined;
      }
    | undefined;
  bands?: ReadonlyArray<{ equipmentId: number }> | undefined;
  attachments?:
    | ReadonlyArray<{
        attachment: string;
        equipmentId?: number | null | undefined;
        label?: string | null | undefined;
      }>
    | undefined;
  romMm?: number | null | undefined;
}

/**
 * The comparison request this module answers. Deliberately not the MCP wire
 * schema: the writer (the bulk log) asks with the stored set's own rig, and the
 * tool asks with whatever the coach stated, so the shape here is the loosest
 * one both can build.
 */
export interface ComparableRequest {
  exerciseId?: number | null | undefined;
  name?: string | null | undefined;
  /** the set's 0-based position (the `setIndex` of the write that stored it) */
  setIndex: number;
  setup?: RigInput['setup'] | undefined;
  bands?: RigInput['bands'] | undefined;
  attachments?: RigInput['attachments'] | undefined;
  romMm?: number | null | undefined;
  /** drop one session from the answer — the writer passes the ref it just wrote */
  excludeSessionRef?: string | null | undefined;
}

/**
 * The signature of the rig as the caller stated it. Attachment catalog ids are
 * deliberately not part of it (see the file header): the token is the rig.
 */
export function signatureFromInput(rig: RigInput): SetSignature {
  const bands = (rig.bands ?? []).map((band) => band.equipmentId).sort((a, b) => a - b);
  return {
    kind: bands.length > 0 ? 'band' : 'weight',
    romMm: rig.romMm ?? null,
    doubled: rig.setup?.doubled === true,
    orientation: rig.setup?.orientation ?? null,
    spacers: rig.setup?.spacers ?? null,
    platformId: rig.setup?.platformId ?? null,
    ropeLoops: rig.setup?.ropeLoops ?? null,
    bands,
    attachments: (rig.attachments ?? []).map(attachmentToken).sort(),
  };
}

/** The signature of a stored set, read through the session view (one builder). */
export function signatureFromView(set: WorkoutSetView): SetSignature {
  return {
    kind: set.bands.length > 0 ? 'band' : 'weight',
    romMm: set.romMm ?? null,
    doubled: set.setup.doubled,
    orientation: set.setup.orientation,
    spacers: set.setup.spacers,
    platformId: set.setup.platformId,
    ropeLoops: set.setup.ropeLoops,
    bands: set.bands.map((band) => band.equipmentId).sort((a, b) => a - b),
    attachments: set.attachments
      .map((row) => attachmentToken({ attachment: row.attachment, label: row.label }))
      .sort(),
  };
}

/** The signature as the caller stated it (before any stored row is consulted). */
function signatureFromQuery(query: ComparableRequest): SetSignature | null {
  const stated =
    query.setup !== undefined ||
    (query.bands ?? []).length > 0 ||
    (query.attachments ?? []).length > 0 ||
    query.romMm != null;
  if (!stated) return null;
  return signatureFromInput({
    ...(query.setup === undefined ? {} : { setup: query.setup }),
    ...(query.bands === undefined ? {} : { bands: query.bands }),
    ...(query.attachments === undefined ? {} : { attachments: query.attachments }),
    romMm: query.romMm ?? null,
  });
}

function attachmentToken(attachment: {
  attachment: string;
  label?: string | null | undefined;
}): string {
  return attachment.attachment === 'other'
    ? `other:${(attachment.label ?? '').trim().toLowerCase()}`
    : attachment.attachment;
}

/** One stored set's signature, straight from the tables. */
function storedSignature(db: Db, setId: number): SetSignature {
  const set = db.$client
    .prepare(
      `SELECT doubled, orientation, spacers, platform_id, rope_loops, rom_mm
         FROM workout_sets WHERE id = ?`,
    )
    .get(setId) as SetSignatureRow | undefined;
  const bands = db.$client
    .prepare('SELECT equipment_id FROM workout_set_bands WHERE set_id = ? ORDER BY position')
    .all(setId) as Array<{ equipment_id: number }>;
  const attachments = db.$client
    .prepare(
      `SELECT attachment, label FROM workout_set_attachments
        WHERE set_id = ? ORDER BY position`,
    )
    .all(setId) as Array<{ attachment: string; label: string | null }>;
  const bandIds = bands.map((band) => band.equipment_id).sort((a, b) => a - b);
  const doubled = (set?.doubled ?? 0) !== 0;
  return {
    // the load kind is what the set stored, never inferred from its sweep: a
    // 100 kg squat with a measured ROM is a mass set
    kind: bandIds.length > 0 ? 'band' : 'weight',
    romMm: set?.rom_mm ?? null,
    doubled,
    orientation: set?.orientation ?? null,
    spacers: set?.spacers ?? null,
    platformId: set?.platform_id ?? null,
    ropeLoops: set?.rope_loops ?? null,
    bands: bandIds,
    attachments: attachments
      .map((row) =>
        row.attachment === 'other'
          ? `other:${(row.label ?? '').trim().toLowerCase()}`
          : row.attachment,
      )
      .sort(),
  };
}

/** Names of the signature fields two rigs disagree on, in a stable order. */
export function signatureDifferences(left: SetSignature, right: SetSignature): string[] {
  if (left.kind !== right.kind) return ['loadKind'];
  const fields: string[] = [];
  if (left.bands.join(',') !== right.bands.join(',')) fields.push('bands');
  if (left.doubled !== right.doubled) fields.push('setup.doubled');
  if (left.orientation !== right.orientation) fields.push('setup.orientation');
  if (left.spacers !== right.spacers) fields.push('setup.spacers');
  if (left.platformId !== right.platformId) fields.push('setup.platformId');
  if (left.ropeLoops !== right.ropeLoops) fields.push('setup.ropeLoops');
  if (left.attachments.join(',') !== right.attachments.join(',')) fields.push('attachments');
  if (left.romMm !== right.romMm) fields.push('romMm');
  return fields;
}

/**
 * Every logged set of one exercise at one literal position, newest first.
 *
 * Identity follows the pre-rebuild fence: when the query carries an `exerciseId`
 * the ids decide (a name is never a fallback for a mismatched id); a name-only
 * query matches the logged spelling, case- and whitespace-insensitively.
 * Abandoned sessions are not history; a pending/skipped row was never a
 * performance and never enters the comparison.
 */
function candidateRows(db: Db, query: ComparableRequest): CandidateRow[] {
  const identity =
    query.exerciseId != null
      ? { sql: 'se.exercise_id = ?', params: [query.exerciseId] as unknown[] }
      : { sql: 'lower(trim(se.name)) = lower(?)', params: [query.name ?? ''] as unknown[] };
  return db.$client
    .prepare(
      `SELECT ws.id AS set_id, s.ref AS ref, s.date AS date, s.title AS title,
              ws.position AS set_position, se.position AS exercise_position
         FROM workout_sets ws
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged'
          AND s.status <> 'abandoned'
          AND ws.position = ?
          AND ${identity.sql}
        ORDER BY s.date DESC, s.id DESC, ws.position ASC`,
    )
    .all(query.setIndex, ...identity.params) as CandidateRow[];
}

function matchOf(
  db: Db,
  row: CandidateRow,
  cache: Map<string, ReturnType<typeof sessionByRef>>,
): WorkoutComparableMatch {
  let tree = cache.get(row.ref);
  if (tree === undefined) {
    tree = sessionByRef(db, row.ref);
    cache.set(row.ref, tree);
  }
  const exercise = tree?.exercises.find((slot) => slot.position === row.exercise_position);
  const set = exercise?.sets.find((candidate) => candidate.position === row.set_position);
  if (set === undefined) {
    throw new Error(`stored set ${row.set_id} vanished from session ${row.ref} mid-read`);
  }
  return {
    date: row.date,
    sessionRef: row.ref,
    sessionTitle: row.title,
    setPosition: row.set_position,
    reps: set.reps,
    kg: set.kg,
    rir: set.rir,
    rpe: set.rpe,
    romMm: set.romMm,
    setup: set.setup,
    attachments: set.attachments,
    bands: set.bands,
    bandSummary: set.bandSummary,
    attachmentSummary: set.attachmentSummary,
    force: set.force,
    forceBasis: set.forceBasis,
  };
}

/**
 * Exact-setup history for one exercise and one literal set position.
 *
 * `excludeSessionRef` drops one session from the answer (matches AND the
 * mismatch candidate): the writer passes the ref it just wrote, because today's
 * own set is not history. With no rig stated, the newest stored attempt's rig is
 * what gets compared — recall, not a guess: `comparedFrom` says which happened,
 * and `comparedSetup` shows the rig so a caller can see what matched.
 */
export function comparableSetsFromSessions(
  db: Db,
  query: ComparableRequest,
  limit = 10,
): WorkoutComparableAnswer {
  const allRows = candidateRows(db, query);
  const rows = allRows.filter(
    (row) => query.excludeSessionRef == null || row.ref !== query.excludeSessionRef,
  );
  // A set the caller excluded is not history — but "the only set at this
  // position is the one you excluded" is a different (and more useful) answer
  // than "you have never logged this", so the two are not collapsed.
  const excludedOnly = query.excludeSessionRef != null && rows.length === 0 && allRows.length > 0;
  const newest = rows[0] ?? null;
  const stated = signatureFromQuery(query);
  const compared = stated ?? (newest === null ? null : storedSignature(db, newest.set_id));

  if (compared === null) {
    return {
      setIndex: query.setIndex,
      comparedSetup: null,
      comparedFrom: 'none',
      matches: [],
      none: {
        message: excludedOnly
          ? `no history at setIndex ${query.setIndex} yet: the only logged set is ${query.excludeSessionRef}, the session you excluded`
          : `no logged set for this exercise at setIndex ${query.setIndex} — nothing to compare yet`,
        differingFields: [],
        candidate: null,
      },
    };
  }

  const matches: WorkoutComparableMatch[] = [];
  const cache = new Map<string, ReturnType<typeof sessionByRef>>();
  let candidate: WorkoutComparableCandidate | null = null;
  for (const row of rows) {
    const signature = storedSignature(db, row.set_id);
    if (signatureDifferences(signature, compared).length === 0) {
      if (matches.length < limit) matches.push(matchOf(db, row, cache));
      continue;
    }
    if (candidate === null) {
      const differingFields = signatureDifferences(signature, compared);
      const match = matchOf(db, row, cache);
      candidate = {
        date: match.date,
        sessionRef: match.sessionRef,
        sessionTitle: match.sessionTitle,
        setPosition: match.setPosition,
        bandSummary: match.bandSummary,
        attachmentSummary: match.attachmentSummary,
        differingFields,
      };
    }
  }

  if (matches.length > 0) {
    return {
      setIndex: query.setIndex,
      comparedSetup: compared,
      comparedFrom: stated === null ? 'newest' : 'query',
      matches,
      none: null,
    };
  }

  const differingFields = candidate?.differingFields ?? [];
  const message =
    candidate === null
      ? excludedOnly
        ? `no history at setIndex ${query.setIndex} with that setup yet: the only logged set is ${query.excludeSessionRef}, the session you excluded`
        : `no logged set for this exercise at setIndex ${query.setIndex} with that setup — nothing to compare yet`
      : `no comparable set — the most recent same-index log (${candidate.date}, session ${candidate.sessionRef}) differs on: ${
          differingFields.length > 0 ? differingFields.join(', ') : 'setup'
        }`;
  return {
    setIndex: query.setIndex,
    comparedSetup: compared,
    comparedFrom: stated === null ? 'newest' : 'query',
    matches: [],
    none: { message, differingFields, candidate },
  };
}
