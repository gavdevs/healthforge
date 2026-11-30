# progress-photos Specification

## Purpose

Dated progress entries for the body's non-scale story: up to three pose-tagged photos
(front/side/back) per user-local day, stored on disk beside the SQLite file with metadata
stripped at ingest, joined by date with optional tape metrics (waist, hip, chest, arm, thigh,
calf, neck, body-fat %), browsed as a timeline and compared two dates at a time. Privacy is the
capability's spine (master spec §2.8): photos never leave the data dir, never transit any MCP
surface, and originals' metadata never survives ingest.

## Requirements

### Requirement: Dated progress entries with pose-tagged photos

The app SHALL store a dated progress entry per user-local day (notes optional) holding up to
three photos tagged by pose — front, side, or back — one per pose. The first photo for a date
SHALL create the entry; re-uploading a pose for the same date SHALL replace that pose's photo,
never duplicate it.

#### Scenario: three poses land on one date

- **WHEN** front, side, and back photos are uploaded for the same date
- **THEN** one entry exists with three photo rows, each carrying its pose and the stored
  filenames, and the entry lists in the timeline newest-first

#### Scenario: re-uploading a pose replaces

- **WHEN** a pose already stored for a date is uploaded again
- **THEN** the entry still holds exactly one photo for that pose, the new file serves, and the
  replaced file no longer exists on disk

### Requirement: Photos never leave the data dir

Photos SHALL be stored as files under the configured photos directory next to the SQLite file,
named by generated identifiers — never original filenames. No upload, copy, or transfer to any
external service SHALL exist, and the serving route SHALL read local files from that directory
only.

#### Scenario: stored beside the database

- **WHEN** a photo is ingested
- **THEN** the full image and its thumbnail exist on disk under the photos directory, and the
  database stores only their bare filenames

### Requirement: Strip metadata at ingest

Every stored photo SHALL be re-encoded at ingest such that EXIF, XMP, and ICC metadata are not
written — orientation baked into pixels first. Ingest SHALL reject non-image content, unsupported
formats, and files over the byte cap, and SHALL generate the thumbnail at ingest, not on request.

#### Scenario: an EXIF-laden upload comes out clean

- **WHEN** a JPEG carrying EXIF (with GPS), an XMP segment, and a comment segment is uploaded
- **THEN** the stored full image and thumbnail contain none of those segments (verified by
  reading the stored file's bytes and decoded metadata) and display upright

#### Scenario: junk is refused

- **WHEN** a non-image payload, an unsupported format, or a file over the cap is uploaded
- **THEN** the upload fails with an explicit message, nothing is written to disk, and no rows are
  stored

### Requirement: The media route serves local files only

Photo files SHALL be served over an HTTP route that accepts a single strict filename segment,
constrains the resolved path to the photos directory, and answers 404 for anything else. No
other route or tool SHALL expose photo bytes or stored paths beyond it.

#### Scenario: traversal never reaches disk

- **WHEN** the route is asked for a name with path separators, dot-dot, or an extension outside
  the stored formats
- **THEN** it answers 404 without touching anything outside the photos directory

### Requirement: Tape metrics on progress dates

A tape or body metric (catalog keys with display units, e.g. waist in cm, body-fat %) SHALL
attach to a date and SHALL upsert per (date, metric) — a repeat replaces. Metrics SHALL render
beside the date's photos in the timeline.

#### Scenario: a waist measurement round-trips

- **WHEN** waist 96.5 cm is saved for a date that has photos
- **THEN** the timeline shows the value beside those photos, and re-saving waist 97.0 for the
  same date yields exactly one row reading 97.0

### Requirement: Side-by-side compare of any two dates

The web SHALL render any two dated entries side by side, pose-aligned: rows by pose present in
either entry, each side showing that date's photo for the pose or an explicit empty slot, with
shared tape metrics shown as deltas.

#### Scenario: a month apart, same poses

- **WHEN** two entries with front/side/back photos are selected for compare
- **THEN** three aligned rows render left/right by date, and each shared metric shows its change
  between the two dates

### Requirement: Photos unreachable over MCP

No MCP tool SHALL expose a photo, a photo path, or photo bytes: the tool list SHALL contain zero
photo-related tools, and no tool output SHALL carry photo fields. The initialize instructions
block SHALL keep stating that progress photos are deliberately unreachable over MCP.

#### Scenario: the surface diff is empty

- **WHEN** tools/list is captured before and after this capability
- **THEN** the tool lists are identical, and a sweep of every tool output contains no photo
  path, filename, or image bytes — the instructions-block refusal sentence is the only mention
