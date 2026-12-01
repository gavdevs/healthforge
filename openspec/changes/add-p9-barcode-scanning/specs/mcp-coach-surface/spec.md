# mcp-coach-surface — P9 delta

## ADDED Requirements

### Requirement: Barcode lookup is on the MCP surface

The MCP surface SHALL expose `lookup_barcode(barcode)`, resolving one product
through the same procedure the web uses (local cache → Open Food Facts →
FatSecret GTIN-13) and returning it in the shape `get_food` returns — id,
per-100 g values, named portions, micros, source, source ref and provenance —
together with the hop that answered and any rung that could not answer.

#### Scenario: a real product comes back loggable

- **WHEN** an agent calls `lookup_barcode` with a code a configured source knows
- **THEN** the response carries `found: true`, the answering hop, and a food whose
  id can be passed straight to `log_food`

#### Scenario: the second call is the cache hop

- **WHEN** the same code is looked up twice
- **THEN** the second answer names the cache as its hop and makes no external
  request

#### Scenario: a miss is reported, not thrown

- **WHEN** no source knows the barcode
- **THEN** the tool answers `found: false` with the attempts and a note offering a
  custom food or a quick entry, and the tool result is not an error

### Requirement: The agents' nutrition fence is documented

The repository SHALL document, for the agents that consume this surface, which
tools read nutrition data, what each returns, and the standing fence: agents read
the external sources only through HealthForge's MCP, and write only through
HealthForge's own MCP tools, so the per-100 g snapshot rule cannot be bypassed.

#### Scenario: the fence is a committed document

- **WHEN** a reviewer opens the nutrition-surface document
- **THEN** it names `search_foods`, `lookup_barcode`, `get_food` and `log_food`,
  states what each returns, and states the read/write fence without offering a
  second provider-facing read path
