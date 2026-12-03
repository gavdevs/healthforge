# Training display units

## Purpose

Keep body mass, training mass and band force coherent on web and LP3 without changing canonical calculations, food quantities or history.

## ADDED Requirements

### Requirement: One display preference for body and training

Web and LP3 SHALL use the same confirmed server preference for Imperial and Metric. Imperial SHALL display/accept body and free-weight mass in lb, mass rates in lb per period, band force in lbf and band geometry in inches, without secondary kg or kgf on those surfaces. Metric SHALL remain selectable and use kg, kg per period, N and mm respectively. Estimated work SHALL remain explicitly labeled in J in both modes.

#### Scenario: all owner-facing mass and force surfaces honor the preference

- **WHEN** the owner switches modes in one client and the other refreshes the confirmed setting
- **THEN** numeric magnitudes and units convert in fields, pickers, previews, setup summaries, plans, history/edits, review, trends, chart values/axes/tooltips, and accessible/error copy, with no second mass or force unit in Imperial
- **AND** unavailable quantities still show unavailable rather than numeric zero
- **AND** legacy structured prescriptions render in the selected unit; if a legacy text load cannot be safely interpreted, Imperial shows a review prompt instead of printing raw kg/kgf as a load or guessing its meaning; original text stays in storage

### Requirement: Display conversion never changes record meaning

Conversions SHALL run at entry and presentation only, with canonical validation and rounding only for presentation. Toggling SHALL NOT write domain records or reinterpret pending numeric input. Food and weighed recipe quantities SHALL remain in grams, and nutrient and energy units SHALL remain unchanged. API, MCP, exports and calculations SHALL keep their canonical units.

#### Scenario: both directions and a pending edit

- **WHEN** a draft started in Imperial remains open while Metric is confirmed, then the reverse is tested
- **THEN** valid pending numbers convert from their unrounded canonical value, incomplete or invalid input remains recoverable with its source unit and cannot silently save in the new unit, and an unchanged field does not write back a rounded value
- **AND** 220.462262 lb ↔ 100 kg, 25 lb ↔ 11.33980925 kg, 10 lbf ↔ 44.482216152605 N, and 38 in ↔ 965.2 mm at input precision
- **AND** switching back changes only the settings record, not old estimates, logs, calculations, or a 150 g diary / 180 g recipe fixture; display labels and numbers change together

#### Scenario: confirmed preference is server scoped

- **WHEN** a phone is offline with a previously confirmed preference or changes server
- **THEN** it does not claim an unconfirmed switch, use another server’s preference, or treat a saved draft as entered in a different unit
- **AND** when no confirmed preference is available for that server, editable body and training quantities remain unavailable until the setting is loaded rather than defaulting to a unit

### Requirement: P18 web band units can ship independently

The existing P18 web equipment add/edit, list, picker, ROM entry, available preview and saved force display SHALL use the shared preference without requiring per-set geometry, LP3 changes or the redesign. This correction SHALL leave P18 inputs’ canonical schema, log math and snapshots unchanged and SHALL NOT present a new type of estimate.

#### Scenario: same band entered and reopened in opposite modes

- **WHEN** the owner enters 5–10 lbf, 38 in rest and 12 in of legacy ROM in Imperial, then reopens the gear and session in Metric
- **THEN** the corresponding displays are approximately 22.2411–44.4822 N, 965.2 mm and 304.8 mm; equivalent inputs in both modes produce the same canonical values and computed J within floating-point tolerance
- **AND** editing another field or toggling back preserves the existing canonical values and saved snapshots exactly; a display toggle is not a force-spec correction
