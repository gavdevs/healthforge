# Design

## Context

P18 shipped band equipment, a per-set `equipment { romMm, stack[] }` payload,
and an estimate snapshot (`meanForceN`, `volumeJ`). Three gaps remain:

- `BandStackItem` is `{ equipmentId, doubled }`, so routing (orientation,
  attachment) and spacers cannot be recorded at all.
- `romMm` is required by the schema, so a set without a trustworthy sweep
  cannot be saved — even though P18 already specifies "no volume, not zero"
  when the basis is missing.
- The web `ExerciseDraft` holds one `stack`/`rom` per exercise and writes it
  onto every set at save; sets therefore cannot differ within an exercise.
- There is no MCP write tool for actual sets (`router.ts` is the only writer),
  so Coach cannot log a session even with a perfect payload.

## Decisions

### Per-band configuration is additive on the existing item

`BandStackItem` becomes:

```
{
  equipmentId: number          // catalog row
  doubled: boolean             // single vs doubled — keep the existing field
  orientation?: 'longways' | 'shortways' | 'unknown' | 'not_applicable' | null
  attachment?:  'bar' | 'handle' | 'plate' | 'foot' | 'door_anchor'
              | 'other' | 'unknown' | 'not_applicable' | null
  spacers?: number | null      // 0–8, count for this set
}
```

`doubled` stays the single/doubled bit because it is already stored in live
P18 rows, backups and the estimate math; a new `mode` enum would create two
sources of truth and a migration. Orientation/attachment are closed enums so
comparable-set matching is exact; `not_applicable` (e.g. no platform) and
`unknown` are distinct from "not recorded" (null/omitted). Spacers are a count
only — no spacer geometry, no length. An equipment row appears at most once per
stack; two of one band is `doubled: true`.

Categorical fields never enter the force math. Orientation or attachment does
not multiply anything; doubling keeps its existing factor-of-two treatment.

### ROM optional, estimate nullable

`romMm` becomes `number | null | undefined`. With a stack and no ROM the set
stores `meanForceN: null, volumeJ: null` and the UI labels the force basis as
missing. With ROM present the existing P18 estimate runs unchanged. This
matches P18's own "an underspecified stack refuses honestly" scenario instead
of refusing the whole set.

### RIR is its own field

`rir: number | null` (0–10, finite) is stored beside `rpe`; neither is derived
from the other, and a set may carry both, one, or none.

### Comparable-set signature is canonical

Comparability key = exercise identity + `setIndex` + setup signature.
Exercise identity is `exerciseId` when both sides have one, else the logged
name trimmed and case-folded. Setup signature:

- the **multiset** of `{equipmentId, doubled, orientation, attachment, spacers}`
  sorted by `equipmentId`, so band order does not matter;
- null orientation/attachment normalise to `unknown` for matching only (stored
  value stays null);
- `romMm` must match exactly, including null-matches-null;
- reps, RIR, RPE, notes and date are excluded.

A weight set (no `equipment`) never matches a band set. A different band, mode,
orientation, attachment, spacer count or ROM makes two sets non-comparable —
the read returns zero matches with a reason, never a looser fallback and never
another set index.

`setIndex` matching is literal. A log without `setIndex` (legacy free log) is
not comparable.

### One write path, two front ends

`log_workout` (MCP) and `workouts.log` (tRPC) both call `logWorkoutSession`, so
snapshot rules, the load-kind fence and validation cannot drift. Because a
session-wide write **replaces** that slot's log, the MCP tool previews with
`dry_run: true` and refuses to replace an existing log unless `confirm: true`;
a first write for a slot needs no confirmation. `get_comparable_sets` is
read-only and returns the most recent exact matches with date, reps, RIR/RPE
and log/set identifiers.

### Web: per-set setup, not per-exercise

Each set row owns its load kind (`weight` | `bands`) and, for a band row, its
own stack/ROM. The exercise-level `bands`/`stack`/`rom` draft state is removed;
"copy previous set's setup" is an explicit, editable convenience. Saved rows
render their stored snapshot read-only, so reopening a mixed session cannot
reassign a set's setup. The remembered ROM default survives only as a prefill
for a fresh row.

## Risks / Trade-offs

- More per-band UI per row: acceptable because the row collapses to a one-line
  summary ("White · single · longways") that opens the editor.
- Free-form real-world routing that the enum cannot express is recorded as
  `other` plus a note; it will not compare equal to a named attachment. That is
  honest — Coach should then ask rather than claim comparability.
- Older clients that send only `{equipmentId, doubled}` remain valid; the new
  fields are optional, and such a set matches only another set with the same
  omissions (normalised to `unknown`).
