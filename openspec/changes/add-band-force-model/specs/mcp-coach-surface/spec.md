# mcp-coach-surface — band force delta

## ADDED Requirements

### Requirement: Band force is readable over MCP, labelled as an estimate

The MCP endpoint SHALL expose two read-only tools: `list_equipment` (every row with its rating,
its model, its λ_lo basis and its modelled lbf range) and `band_force` (a stack by id or label,
the rep's travel in inches, optional reps and top ratio), returning force at both ends of the
stroke, the stroke mean and work in in·lbf, marked `estimated` with the honesty note. Neither
SHALL report kg, mm or joules.

#### Scenario: a coach quotes a number from the tools

- **WHEN** a coach calls `band_force` with `White` singled and a 20 in rep
- **THEN** the result carries 40 lbf at the top of the stroke, 31.99 lbf at the bottom, the
  stroke mean, its work in in·lbf, `estimated: true`, and a note naming the model and its basis

#### Scenario: an unknown band is refused by name

- **WHEN** `band_force` is called with a label no equipment row carries, or a stretch past 3× rest
- **THEN** the call returns `isError` text naming either the missing label (pointing at
  `list_equipment`) or the manual's 3× limit, and reports no force
