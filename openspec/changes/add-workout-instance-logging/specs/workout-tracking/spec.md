# Workout tracking delta

## MODIFIED Requirements

### Requirement: Guided session logging

MCP, web and LP3 SHALL read prescriptions separately from actuals and save confirmed changes by original instance ID, actual local workout date and expected revision. Partial saves SHALL keep existing actuals, leave omitted unrecorded slots blank and require at least one confirmed actual. Explicit finish SHALL require an actual for every slot. Edits to completed sessions SHALL preserve completion and SHALL NOT delete actuals.

#### Scenario: a full session logs from the web

- **WHEN** the owner fills every prescribed slot and explicitly finishes
- **THEN** every actual is saved, the completion survives reload on all surfaces and retry does not create another log or completion
- **AND** absent optional load or effort fields do not block completion; saving all rows with partial intent still leaves the session partial

#### Scenario: partial sets are honest

- **WHEN** only slots one and three of three are confirmed, or finish is requested without all three
- **THEN** a partial save persists the first and third actuals at their original slots with slot two blank; an invalid finish writes nothing
- **AND** another client can resume and fill slot two without replacing slots one and three or creating a second log

#### Scenario: Web preserves draft data through refusal

- **WHEN** a web save fails or the browser receives a revision conflict
- **THEN** the per-row editor retains the unsaved input, distinguishes it from server-confirmed actuals, and shows a fresh read for explicit reconciliation
- **AND** canceling a setup copy, skip prompt or restart preview writes nothing

### Requirement: Workout completion in the weekly summary

The workout plan-week review SHALL count instances in the current generation's week scheduled through server-local today, including partial, skipped and legacy unknown. Only explicit complete SHALL count toward the rounded whole-percent numerator; with no due instances the percentage SHALL be null. Rest, future and superseded unstarted slots SHALL NOT count. Archived schedules and outcomes SHALL remain readable; nutrition and weight math SHALL stay unchanged.

#### Scenario: a seeded week reports its completion

- **WHEN** four active-generation instances are due and there is one complete, one partial, one skipped and one unrecorded
- **THEN** all weekly review surfaces show one of four (25%) plus the breakdown; an empty denominator yields null, and the nutrition and weight results match the fixture without training data

#### Scenario: Coach counts actual evidence, not planned work

- **WHEN** a partial session records two actual sets, a skipped session records none and legacy history has no explicit outcome
- **THEN** Coach context counts only confirmed performed sets, including those within partial sessions, and reports legacy evidence separately without inventing any outcome
- **AND** a zero-rep attempt stays visible as a confirmed attempt, not a performed set or an omitted row; no empty slot, skip or scheduled restart contributes a performed set

## ADDED Requirements

### Requirement: Independent identity and actuals for each set

Each scheduled instance SHALL have stable exercise occurrences and planned set slots, and at most one actual identity per slot. A slot's stable index SHALL NOT change with gaps, edits or display order. Planned setup and targets SHALL NOT become actuals automatically. Each actual SHALL independently record confirmed repetitions and optionally load, effort, cadence and recorded setup.

#### Scenario: Same exercise, independently edited rows

- **WHEN** rows one and three use different band stacks or doubled flags and row two later explicitly uses the same setup as row one
- **THEN** the exact IDs and flags, routing, implement and spacers where supported, reps and optional metadata read back for each row; editing one changes neither neighbor; repeated exercises with the same library ID within a session retain distinct occurrence identities
- **AND** a slot may save with measured mass in kg or a band stack, but not positive free-weight mass plus bands; blank load is not a measured zero

#### Scenario: Effort and resistance carry their basis

- **WHEN** an actual has optional RIR (non-negative integer reps in reserve) or cadence (ordered eccentric/bottom/concentric/top seconds, each non-negative), or an old record has only RPE
- **THEN** the response preserves these as distinct fields and never converts RPE to RIR or fills absent metadata
- **AND** optional geometry is stored in canonical units per the existing setup contract, and missing or ineligible evidence returns null resistance/work with a reason, not a guessed estimate; comparable setup alone does not prove comparable force

### Requirement: The logger finds the last comparable completed set

Logger readback SHALL select the latest earlier performed actual with the same stable exercise ID, planned index and exact normalized setup as the selected row's draft (or saved setup if unedited). Performed sets in partial sessions qualify. Unknown material setup SHALL NOT match. Fallback evidence SHALL be labeled non-comparable. Explicit copy SHALL stage only editable setup on the selected row.

#### Scenario: Exact recorded match beats a newer similar set

- **WHEN** a newer set differs by one band's ID or doubled flag, routing, implement or spacers, and an earlier set has the exact recorded combination
- **THEN** the logger shows that earlier set's date and recorded actuals as the match, even if known order-insensitive picks were supplied in a different order or catalog labels were renamed
- **AND** a higher-rep row at a different index, a different stable exercise with the same label, unsaved historical input and zero-rep attempts cannot win; later-dated and same-instance rows are excluded

#### Scenario: Editing a candidate refreshes comparison without saving

- **WHEN** the owner changes one unsaved row's setup or workout date so that its previous exact match no longer qualifies
- **THEN** only evidence for the current candidate is shown as comparable; an out-of-order lookup reply cannot relabel the old match as current, and neither the draft nor the source history is written by lookup

#### Scenario: Unknown and legacy records do not imply sameness

- **WHEN** only older similar or legacy rows exist with missing exercise ID, uncertain set index, unknown material routing or ambiguous gear
- **THEN** the logger shows no proven comparison and identifies a displayed fallback as non-comparable, even if two records omit the same value
- **AND** an explicit known-none or not-applicable value can match its equivalent, unlike unknown; stable IDs and recorded facts, not present-day gear defaults or names, determine comparison

#### Scenario: Setup reuse is a draft action

- **WHEN** the owner chooses a prior setup, comparable or explicitly labeled otherwise
- **THEN** that setup alone becomes editable on the selected row; no reps, completion, effort, measurement or force estimate is copied, no record is written, and retired gear needs explicit resolution before save

### Requirement: History keeps recorded sets and snapshots

Saved set identities, actual dates, source prescriptions and recorded equipment/force basis SHALL remain attached to their original instances. Legacy information SHALL remain readable without invented identities, missing positions, setup or outcomes. A compatible backup/restore and catalog edit SHALL preserve history. A stale or legacy editor unable to preserve a record SHALL fail without writing.

#### Scenario: History survives a correction and catalog changes

- **WHEN** gear is renamed, retired or recalibrated and the owner updates only notes or reps
- **THEN** original gear and basis remain unchanged; only an explicit material correction may change the basis, and any reps-only work correction uses the pinned per-rep basis when available
- **AND** legacy P18 numbers and their basis survive without deriving missing start/end force, geometry or RIR from current settings; compact ambiguous history stays visible without claiming a specific slot match

### Requirement: One lifecycle for scheduled outcomes

The shared schedule SHALL distinguish future upcoming and due unrecorded from explicitly partial, complete and skipped. Rest SHALL NOT be an instance. Reads SHALL retain scheduled and actual dates separately, with absent actual date for a skip, and expose the same state, revision and actuals by instance ID in active and historical views.

#### Scenario: Skip targets exactly one due item with no makeup

- **WHEN** the owner explicitly skips a due unrecorded instance by ID
- **THEN** only that item becomes skipped, records the decision date, writes no actual set, and returns the first current-generation due unrecorded or partial instance ordered by scheduled date then prescription order (or the first future instance labeled upcoming, or none)
- **AND** the other instances keep their dates; rest, a future item, a partial or complete item and a superseded unstarted item are refused without writes

#### Scenario: Safe undo and an intentional late correction

- **WHEN** the owner undoes the skip by identifying the decision and current instance revision before any intervening change, while that generation is current
- **THEN** the same ID returns to due unrecorded and the skip and undo remain visible in history
- **AND** undo after a competing transition or restart is refused; replacing a skip with late actuals in the current generation needs explicit correction against the latest revision, preserving the scheduled date and prior skip evidence

### Requirement: Revisioned writes and recoverable receipts

Scheduled commands SHALL atomically validate the target, payload and expected revision, update state, and record a durable receipt scoped to the owner and operation ID. A repeat of the same normalized request SHALL return its original result before checking any newer revision. Reusing an operation ID with different content SHALL fail. A receipt SHALL NOT substitute for a fresh state read.

#### Scenario: Lost response and competing edit

- **WHEN** a response is lost after commit, the client or server restarts, and another client changes the same instance before the retry
- **THEN** replay returns the original receipt, exact readback shows the newer state, and no extra log, set or transition is created
- **AND** a different operation with the stale revision fails, exposes the current revision to the authorized caller, and leaves the attempted draft available for explicit reconciliation

#### Scenario: All or nothing

- **WHEN** a write includes valid edits plus a duplicate slot, unknown equipment ID, out-of-prescription slot or invalid transition, or persistence fails before commit
- **THEN** no actual, outcome, schedule or success receipt changes; after recovery an uncommitted request can be retried with the same operation ID and must still pass revision validation

### Requirement: Date-based restart previews a new schedule generation

Restart SHALL anchor a new generation of the current block's unchanged prescription to an explicit server-local calendar date no earlier than today. Preview SHALL write nothing and bind the exact dates, retained evidence and superseded old slots to the current plan, time zone and generation revision. Confirmation SHALL require the exact preview and explicit owner consent before creating a generation atomically.

#### Scenario: Explicit restart preserves history and creates one schedule

- **WHEN** a block has completed, skipped, partial and untouched instances and the owner accepts an unchanged preview for a named start date
- **THEN** the new schedule is computed from that anchor and original week/day offsets, with one new instance per prescription occurrence and no copied actuals; it is the only current generation even if the start is future
- **AND** old identities, dates, revisions, outcomes and logs remain readable; old instances without an outcome or actuals are shown as superseded and not offered as makeup; the restart receipt and retry identify the same generation and dates

#### Scenario: Stale preview or invalid confirmation changes nothing

- **WHEN** the active plan, prescription, time zone, schedule or any source instance outcome/actual changes after preview, the chosen date is now in the past, or confirmation changes a preview parameter or omits consent
- **THEN** no schedule, log or receipt is created and a fresh valid preview is needed; a retry of a previously committed confirmation still returns its original receipt

#### Scenario: Resume partial after schedule restart

- **WHEN** an old partial is resumed from history after restart
- **THEN** an explicit resume against the original ID and fresh revision can update or finish it in the original generation with its dates and actuals intact
- **AND** stale offline drafts are never moved to a new slot, old edits do not change current-generation adherence, and neither generation gains a duplicate log
