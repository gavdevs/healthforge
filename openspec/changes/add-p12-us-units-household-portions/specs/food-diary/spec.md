# food-diary — P12 delta

## ADDED Requirements

### Requirement: A display-units preference governs every readout

The app SHALL store a `units.display` preference (`us` or `metric`, default
`us`) and render every mass, volume and tape readout in it: body weight and the
trend rate, tape metrics and their compare deltas, diary entry quantities, the
water total and goal, portion labels, and recipe cooked weights and basis.

#### Scenario: switching units

- **WHEN** the owner switches the preference from `us` to `metric`
- **THEN** the weight trend, body metrics, entry quantities and water readouts re-render in
  kg/g/ml/cm immediately, and the choice persists across a restart

### Requirement: US readouts keep the exact metric value alongside

With `us` selected, weights SHALL render in lb (or oz below a pound) to one
decimal, volumes in cup/tbsp/tsp or fl oz, and tape in inches, with the exact
metric value kept as the secondary number where the scale reading matters
(`3.5 lb (1,588 g)`). With `metric`, readouts SHALL be kg/g, ml and cm.

#### Scenario: a portion weight

- **WHEN** a 151 g portion renders with `us` selected
- **THEN** it reads `5.3 oz` with `151 g` still shown beside it

### Requirement: Storage and inputs stay metric

The display preference SHALL NOT alter stored values or any input field. Diary
grams, cooked weight grams, water ml and tape cm SHALL be stored and accepted
exactly as before; the grams field SHALL never show or accept a converted unit.
Changing the preference SHALL leave every stored row byte-identical.

#### Scenario: grams unchanged by display

- **WHEN** a 100 g entry is logged and the preference is then changed to metric
- **THEN** the diary row still reports `grams: 100` and `quantityKind: "grams"`

#### Scenario: the grams field stays grams

- **WHEN** the quantity sheet is open with `us` selected
- **THEN** the numeric input is still labelled and valued in grams, while the portion chips and
  the preview carry the US weight alongside the grams
