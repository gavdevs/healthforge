# Workout tracking delta

## MODIFIED Requirements

### Requirement: Bands are equipment with an honest, incomplete physics model

The app SHALL store owner-authored equipment with stable IDs, including bands and non-band setup gear. A band SHALL be valid without a force curve. Settings SHALL distinguish ratings, provisional dimensions and verified inputs. Band pickers SHALL sort by known minimum force, then label, with unknown values last. Catalog edits SHALL NOT rewrite logged snapshots.

#### Scenario: band pickers sort by the force that starts the rep

- **WHEN** the picker renders bands with minimum ratings of 5 lbf and 20 lbf and a third without a rating
- **THEN** the known minima sort first in ascending order, each label and available rating is shown, and the last band remains selectable
- **AND** the rating is not presented as this rep’s start force

#### Scenario: a spec edit leaves logged sets alone

- **WHEN** the owner corrects a band's force specification after sets were logged
- **THEN** prior values and their sources are unchanged and future sets obtain the updated eligible basis

### Requirement: A band set logs a stack with a doubled flag and a range of motion

Each band set SHALL record its own stack of equipment IDs and per-band singled/doubled choices, with optional range. A band set SHALL NOT also carry a positive free-weight load. Band sets SHALL NOT enter mass tonnage, Epley, best-set or PR math; any band work SHALL be a separately labeled estimated-J series. A chart subtotal with unresolved sets SHALL disclose that it is partial.

#### Scenario: band sets stay out of the weight leaderboard

- **WHEN** one exercise has free-weight sets, band sets with estimates and band sets without estimates
- **THEN** only mass sets affect mass analytics and the separate estimated-J series marks partial coverage or an unavailable point, never a fabricated zero

#### Scenario: a set is one kind of load

- **WHEN** a set attempts to carry both positive free-weight mass and a band stack
- **THEN** validation refuses the ambiguous set without writing it

#### Scenario: equipment and routing vary by set

- **WHEN** the owner records deadlift set 1 and a bent-over row as doubled, a curl as singled, and deadlift set 2 with a different pick
- **THEN** all sets preserve the explicit selection and reps through reload and edit; none is inferred from exercise name or copied over its neighbor
- **AND** a stack can mix singled and doubled entries, and a set with no calibrated basis can save without a range

### Requirement: Band volume is the integral of the stack's force curve over the range of motion

New setup estimates SHALL use evidence that covers the exact setup and rep interval. Supported start, end and displacement-weighted mean pull SHALL be labeled estimates; estimated work SHALL integrate effective pull along implement travel and multiply by actual reps. Missing evidence SHALL produce null, not extrapolated or partial-stack pull. Legacy P18 mean and work SHALL remain intact under their original basis.

#### Scenario: one doubled band over a known range

- **WHEN** a legacy P18 snapshot of the doubled 15–35 kgf fixture at 300 mm and 10 reps is reopened
- **THEN** its mean of 333.4261 N and work of 1000.2783 J remain unchanged within floating-point tolerance, neither start nor end is backfilled, and its legacy basis is labeled

#### Scenario: an underspecified stack refuses honestly

- **WHEN** an owner saves a set without evidence matching the recorded setup, with only nominal band ratings or provisional dimensions, or with a set interval outside the supported force curve
- **THEN** actual setup and reps save, estimated fields without support are null, and the preview and saved view explain the missing basis rather than showing a subset, a generic doubling correction, or a fallback P18 estimate

#### Scenario: supported complete setup and true zero

- **WHEN** verified effective pull goes from 40 to 80 N over 100 mm of implement travel and the owner records 10 reps
- **THEN** the snapshot labels 40/80/60 N as start/end/mean estimates and 60 J as estimated work using linear interpolation
- **AND** an explicit zero-rep attempt with that same supported interval shows 0 J, whereas a blank slot has no actual and a zero-rep attempt with no basis has unavailable work

#### Scenario: a single direct measurement is not a set estimate

- **WHEN** an owner records one measured force observation at a known position without a curve spanning the set interval
- **THEN** the observation is labeled measured with its position and source; start/end/mean estimates and work remain unavailable

#### Scenario: recorded range is not sufficient evidence

- **WHEN** two recorded setups have the same numeric travel but one uses an unverified origin or a different attachment site from the only verified curve
- **THEN** the matching setup can use the curve only over the covered interval, and the other preserves its notes, range and reps but shows unavailable with the mismatched or missing basis
- **AND** editing only a free-text setup note has no effect on the matching estimate

## ADDED Requirements

### Requirement: Repeatable per-set setup is independent of force evidence

Web and LP3 SHALL distinguish actual implement, platform or anchor, available routing orientation (longways, shortways, unknown, or not applicable), band stack, sling/rope, spacers, wedges and setup notes from verified force inputs. The owner SHALL be able to opt into Harambe catalog suggestions or use generic gear. No gear, geometry or force basis SHALL be assigned based on lift name or catalog branding.

#### Scenario: original Plate setup is recorded without assumptions

- **WHEN** the owner selects K Bar, the original Plate, unknown orientation and records sling and spacer details without verified pull data
- **THEN** the setup is valid and readable with its unknown orientation, no CyberPlate geometry, no automatic doubling factor and no estimate

#### Scenario: explicit setup reuse

- **WHEN** the owner chooses Use last setup on an unrecorded set
- **THEN** a dated, editable copy of the most recent recorded setup for that exercise is staged on that set only, not its reps, effort, measured observation or saved estimate
- **AND** a retired item stays identified and requires owner resolution before reuse; cancelling leaves the target and source unchanged

### Requirement: History shows recorded gear and basis

Logged setup labels, IDs, selections, actuals and estimate basis SHALL be retained by set slot and survive catalog rename, retirement, unit changes, compatible backup/restore and unrelated edits. Recalculation SHALL follow an explicit material correction, never a view or save of unrelated fields. Missing legacy context SHALL stay unknown. Measured observations SHALL be labeled separately from estimates derived using them.

#### Scenario: edit a historical note after catalog change

- **WHEN** the owner renames gear, records a newer curve and edits only a historical set’s free-text note
- **THEN** its original gear snapshot, curve version and N/mm/J numbers remain unchanged on both clients and Coach sees the recorded values

#### Scenario: an older editor cannot flatten enhanced history

- **WHEN** a legacy session-wide save lacks the extended setup fields for a session that already has them
- **THEN** the server preserves the extended sets or refuses the unsafe write; it does not overwrite one set's setup with another's or drop its recorded measurements
- **AND** a supported reps-only correction retains the saved force basis and uses the pinned per-rep work rather than today's catalog

#### Scenario: an old set has no calibration record

- **WHEN** legacy backup data has P18 IDs and numbers but no original display label, implement or force input provenance
- **THEN** preserve the IDs and numbers, mark unavailable details unknown, and never backfill them from today's catalog as recorded facts
