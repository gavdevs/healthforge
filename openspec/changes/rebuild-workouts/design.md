# Design — rebuild-workouts

Screen-by-screen detail (layouts, copy, states, measurements, card table) lives in
`docs/plans/workouts-rebuild.md`. This file records the decisions and the alternatives they beat, so a
future reader does not reopen them by accident.

## Context

`workout_logs.exercises` is a JSON blob written whole; the web logger edits one long page inside the
app's 672 px phone column; the phone app records reps only. The product rules already agreed (no
streaks, three doors, honest durations, felt-vs-measured as calibration, imperial primary, never
silent) exist as prose in `docs/design/helios-web/pages.md` and were never enforced in the shipped
surface. The band force model (`docs/research/band-force-model.md`, card `t_730b7505`) is about to give
every band set a modelled force interval — which needs somewhere to live that is not a JSON string.

## Goals

1. One decision per screen; a session that can be half-finished and resumed.
2. Full-bleed diary shell on web; measured row grid on the phone.
3. Every number defensible: measured, modelled-and-labelled, or `—`.
4. Owner history preserved exactly, with a proof.
5. No new design decision required by any build card.

## Non-goals

Streaks, badges, points, social, per-session PR boards, auto-adjusted loads, metric-primary display,
video on the phone, plan authoring in the work surface, deletion of history, a combined
effort/tonnage "score".

## Decisions

### D1 — Normalized tables, not a bigger JSON blob

**Decision.** `workout_sessions`, `workout_session_exercises`, `workout_sets`, `workout_set_bands`,
plus `workout_set_attachments` for the ordered list of what a set is attached to (§13: the setup belongs
to the set, the band rows are identity only).
**Why.** Partial state, idempotent set writes, per-set force snapshots and cross-set queries (comparable
history, last performance) are all row operations. JSON made every one of them a whole-document rewrite
and made "resume" impossible without inventing a side file.
**Alternatives.** (a) Keep JSON and add a draft table — two sources of truth for the same set, rejected.
(b) Version the JSON with set-level patches — still no unique key, still no foreign key to `equipment`.
**Cost.** A migration and a dual-write window on the old route; accepted, and bounded by W12.

### D2 — `workout_logs` is an archive, never a migration target

**Decision.** Additive migration, backfill, both-way link (`legacy_log_id`), no `UPDATE`/`DROP`/rename.
**Why.** Five sessions and 28 band sets are the owner's only training record. An additive migration is
reversible by deleting new rows; a destructive one is not.
**Alternative.** Rewrite `workout_logs.exercises` into the new shape and drop the column — rejected on
risk alone; it also destroys the audit trail that proves nothing was lost.

### D3 — The session is its own route; the set is its own screen

**Decision.** `/workouts/session/$ref` and `/workouts/session/$ref/set/$position`.
**Why.** Resume needs an address that survives a reload, a phone, and a Coach link. "In place" was the
approved mockup's choice and it is what makes a partial session unrepresentable in the URL space.
**Alternatives.** (a) Session as a region of `/workouts` — cannot deep-link, cannot resume after a
reload without hidden state. (b) A set as a bottom sheet — hides the fields the owner is editing, and
the phone has no sheet vocabulary at all.

### D4 — Full-bleed means the diary's own numbers, not "no max-width"

**Decision.** `.target-line-shell` on `/workouts*`: `max-width: 1512px`, `padding-inline:
clamp(16px, 4vw, 64px)` → 1 309.8 px of content at a 1440 viewport (91.9 %), 358 px at 390.
**Why.** The owner asked for the front page's design; copying its container is the literal reading, and
it measures 1.95× the current column.
**Alternative.** Remove the cap entirely — at 2560 px the diary and the workout surface would diverge,
which is the opposite of the request.

### D5 — A closed token set, enforced by a script

**Decision.** 6 type sizes (11/13/15/19/24/34–56), 7 spacing steps (4–48), one rule weight, 46/52 px
rows, 12 icons, `var(--radius-ui)` = 0. Anything else fails `check-workout-tokens.mjs`.
**Why.** The current surface has 7 sizes and 40 spacing tokens, i.e. no scale at all; a guideline would
erode in two cards, a gate will not.
**Alternative.** Reuse the diary's global classes verbatim — they are dashboard-specific (chart columns,
meal rows); new prefixed classes keep the diary untouched while sharing its values.

### D6 — Separators and marks, not cards

**Decision.** Rows on a 1 px rule, selection by filled mark or white underline; no cards, shadows,
gradients, or radii on either surface. Web keeps the diary's dark palette; the phone stays `#000/#FFF/#BBB`.
**Why.** It is the existing language on both sides, and the phone's SDK cannot render a card without
competing with `ActionButton`.

### D7 — Force interval is a snapshot with a basis code

**Decision.** Per set: `force_lo_n`, `force_hi_n`, `work_j`, `lambda_lo`, `lambda_hi`, `force_method`,
`force_basis` (`complete | rom_missing | spec_missing | model_missing`), `computed_at`.
**Why.** The model (card `t_730b7505`) will change; a stored reading with its method and basis is
reproducible and honest, while a read-time recomputation silently changes history. `force_basis` makes
"no estimate" self-explaining, which the product rule "never silent" requires.
**Alternatives.** (a) Compute on read — history drifts whenever C or λ changes; rejected.
(b) Store only mean force — cannot show an interval, and the interval is the honest shape for a
non-linear elastomer.
**Dependency.** `C`, `lambda_hi`, derived `lambda_lo` stay on `equipment`, owned by the band-force card.
This change stores their result and never re-derives them.

### D8 — Idempotence by `ref` and by position, not by timestamp

**Decision.** Client-minted `ref` (uuid) on the session; `PUT` on `(session_exercise.position,
set.position)`; `version` CAS for status changes.
**Why.** Offline queues retry; timestamps collide; "newest write wins" on a whole session loses a set.
**Alternative.** Server-issued ids with a client temp-id map — more moving parts for the same guarantee.

### D9 — Felt effort is collected at close, once, skippable

**Decision.** One 0–10 tap on the close sheet, `felt_rpe` on the session; skipped stays null.
**Why.** Calibration needs the felt half, but a per-set RPE is a second decision per set. Null is
displayed as `—`, so skipping costs nothing and never fabricates a 0.
**Alternative.** Per-set RPE only — the existing surface's mistake: it makes logging a questionnaire.

### D10 — Charts leave Today

**Decision.** Band-work trend and week bars live on History; Today carries none.
**Why.** One decision per screen. The approved mockup put a trend on Today; that is a deviation recorded
below.

## Superseded mockup decisions

| Mockup (`docs/design/helios-web/pages.md`) | Rebuild                                                               |
| ------------------------------------------ | --------------------------------------------------------------------- |
| `--maxw: 1280px` centring cap              | diary shell: 1512 px max + 4 vw gutter                                |
| Session opens in place on `/workouts`      | own route `/workouts/session/$ref`                                    |
| History is a `#history` anchor only        | own route `/workouts/history` (already on `factory/hl-web-fullbleed`) |
| Band-work trend on Today                   | History only                                                          |
| Week strip may read "missed"               | never; marks only, "a gap is a gap"                                   |
| Charts on the exercise page share a panel  | one chart mode at a time, separate units, never combined              |

The LP3 mockups keep their geometry (1080×1240, 1 u = 40 px, 3/4/2 u bars, three colours, 1 dp rules)
and are redrawn for IA and copy.

## Migration and rollback

Forward: migration (next free number, after the band-force migration) → tables → idempotent backfill →
digest proof (5 sessions, 28 band set entries, per-set tuple equality) → new read/write path behind the
same service → old route retired only after acceptance.

Rollback: delete the new tables' rows and drop the four tables; `workout_logs` was never touched, and
the old route still reads it until W12.

## Risks

| Risk                                    | Response                                                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------- |
| Band-force migration renumbers/races    | W1 waits for it and takes the next free migration number; nothing hardcodes `0016`           |
| Dual-write drift while both paths exist | Reads cut over in W3, writes in W2, and the digest test runs in the acceptance card too      |
| Duration medians from 5 logs            | `est.` below n = 3, `—` with nothing; never a bare number                                    |
| Token gate blocks legitimate odd values | Escape hatch is a one-line addition to the token table with a review, not an inline override |
| Copy budget feels tight for error text  | Error strings live in the exempt list (they are behaviour, not row copy)                     |

## Open questions

None that block the build cards. One cosmetic choice is left to the owner's word at acceptance: whether
the 1512 px cap should be removed on workout surfaces (one declaration), and whether History keeps a
nav entry or is reached from the Today footer row only (one link).
