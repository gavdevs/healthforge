## ADDED Requirements

### Requirement: Roomy nutrition label on Light Phone III

Today SHALL present calories, protein, total carbs and fat in a wheel-scrollable nutrition-label layout with thin rules and roomy rows. Carbohydrate detail SHALL show fiber, sugar alcohols and net carbs; micronutrients SHALL be reachable independently.

#### Scenario: Read without packing the first screen

- **WHEN** the user opens Today on the phone
- **THEN** its primary totals are legible with at least 44 dp macro rows, and carbohydrate and micronutrient details are discoverable without extra default rows

### Requirement: Native navigation and preserved behavior

The app SHALL use pinned SDK navigation for Today, Log, Body and Plan, retain existing settings and logging routes, and preserve cache-first reads and hardware input handling.

#### Scenario: Toggle sections and return from a detail

- **WHEN** the user traverses sections and opens and returns from a detail
- **THEN** the destination and back behavior are clear, prior scroll state is retained, and existing barcode logging stays reachable without adding label-photo capture

#### Scenario: A refresh fails with a cached day

- **WHEN** the network is unavailable and last-known data exists
- **THEN** the cached day is marked stale and remains readable without polling while the panel is dark
