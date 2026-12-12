# food-diary specification (delta, add-nutrient-presence)

## ADDED Requirements

### Requirement: An unreported nutrient is unknown, never zero

Every nutrient total the diary returns SHALL report `{ value, knownCount, entryCount }`. `value`
SHALL be `null` when no contributing entry reported that nutrient, and SHALL be the sum of the
reporting entries otherwise. No write path SHALL substitute zero for an omitted nutrient.

#### Scenario: four macro-only panels

- **WHEN** a day holds four quick entries that report kcal and macros but no sodium
- **THEN** the day's sodium total is `{ value: null, knownCount: 0, entryCount: 4 }` and the panel
  reports it as not published rather than as 0 mg

#### Scenario: a genuine zero is preserved

- **WHEN** an entry explicitly reports `sodiumMg: 0` (a food whose panel prints 0)
- **THEN** the total is `{ value: 0, knownCount: 1, entryCount: 1 }`, distinct from unknown

#### Scenario: mixed reporting

- **WHEN** three entries report sodium and two do not
- **THEN** the day's sodium is the sum of the three with `knownCount: 3, entryCount: 5`

### Requirement: Sugar alcohol is a first-class food nutrient

A food SHALL carry an optional `sugarAlcoholG` per 100 g, counted in `nutrientCount`, scaled by grams
into an entry's snapshot, and returned on food reads. When both the column and the legacy polyol
micro key are present, the column SHALL win.

#### Scenario: a polyol-sweetened food scales correctly

- **WHEN** a food with `sugarAlcoholG: 8` per 100 g is logged at 150 g
- **THEN** the entry reports 12 g of sugar alcohol and its net carbohydrate subtracts it

#### Scenario: a legacy row still reads

- **WHEN** a snapshot written before this change (polyols in `micros`, no column) is read
- **THEN** its sugar alcohol value is unchanged
