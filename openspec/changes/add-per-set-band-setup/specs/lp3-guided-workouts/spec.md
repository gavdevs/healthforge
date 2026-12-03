# LP3 guided workouts delta

## ADDED Requirements

### Requirement: Band setup uses the existing set row

The LP3 guided workout SHALL keep actual reps directly editable and show a compact setup summary/action per set. The action SHALL open the owner’s catalog selections, reuse and optional details within the same workout and return to the same set. It SHALL distinguish the prescription from actual equipment and show a missing basis without blocking a save.

#### Scenario: reuse, change one pick and resume

- **WHEN** the owner opens a scheduled workout from Today or Plan, enters 19 reps, uses the last setup on that set, then enters 16 reps and changes one band's mode on the next set
- **THEN** each set shows its own compact summary, the third blank set remains unrecorded, and Back returns to the originating set or screen without discarding draft values
- **AND** after save, the web shows both actuals in their original slots with their respective equipment and basis

#### Scenario: setup-only logging with optional geometry

- **WHEN** the owner selects catalog gear and enters actual reps but has no verified range or force curve
- **THEN** the primary row shows the recorded setup and unavailable estimate, and saves without opening a calibration editor or requiring any force number
- **AND** the detail sheet distinguishes reported range or setup notes from verified inputs and shows any supported estimate in the confirmed shared units

### Requirement: Setup drafts share guided recovery and conflict handling

The existing guided draft, indexed session identity and save reconciliation SHALL cover setup as well as reps. An interrupted save SHALL retain both; a concurrent edit to setup on the same set SHALL NOT be overwritten by stale input. Reopening history SHALL show the recorded setup before any explicit edit, not prefill current gear.

#### Scenario: lost response and competing setup edit

- **WHEN** LP3 loses the response after a setup save, restarts and retries
- **THEN** it reconciles the original operation without duplicating the set or log
- **AND** if a competing web edit changed the same set before the phone's operation landed, the phone shows a conflict, retains the draft and does not replace the web setup until the owner reconciles it
