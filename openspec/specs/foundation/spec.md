# foundation Specification

## Purpose

The scaffold this repo stands on: the pnpm + nx monorepo shape (apps/api, apps/web, packages/{shared,config,ui}), the migration machinery, the MCP endpoint mounted at /mcp (streamable HTTP), scripts/verify-mcp.sh, and the OpenSpec workflow itself. Every later capability builds inside this frame.

## Requirements

### Requirement: Monorepo workspace layout

The repository SHALL be a pnpm + nx monorepo with `apps/{api,web}` and
`packages/{shared,config,ui}`, all workspace packages under the `@healthforge/*` scope, and
linting/formatting via Biome.

#### Scenario: fresh clone installs

- **WHEN** a contributor runs `pnpm install` on Node 22 in a fresh clone
- **THEN** the install completes with no peer-dependency errors and all workspace projects resolve

#### Scenario: lint gate

- **WHEN** `pnpm lint` runs
- **THEN** biome exits zero with no errors

### Requirement: Single-process API

The API SHALL be a single Hono process on `@hono/node-server` serving tRPC v11 under `/trpc`, the
built web app when present, and a health procedure usable by container health checks.

#### Scenario: health check

- **WHEN** a client requests `/trpc/health`
- **THEN** the response contains `{"status":"ok"}`

#### Scenario: placeholder tRPC procedure proves client wiring

- **WHEN** the web dashboard loads
- **THEN** it renders a message fetched through the typed tRPC client from the placeholder
  procedure, demonstrating end-to-end client wiring with zero manual fetches

### Requirement: MCP endpoint

The API SHALL expose an MCP streamable-HTTP endpoint at `/mcp`, creating a fresh stateless server
per request, and SHALL answer `initialize` with the healthforge server info. P0 registers exactly
one placeholder tool (`get_app_info`) — the real Coach tool surface (master spec §6) is out of
scope.

#### Scenario: initialize round trip

- **WHEN** a client POSTs an MCP `initialize` request to `/mcp`
- **THEN** the response includes `serverInfo` with name `healthforge`

#### Scenario: verify script

- **WHEN** `scripts/verify-mcp.sh` runs against a live instance
- **THEN** initialize, tools/list, and a `get_app_info` tools/call all pass and the script exits
  zero

### Requirement: Database machinery without domain schema

The API SHALL persist to a single SQLite database (better-sqlite3 + drizzle) in WAL mode under
`./data/`, applying migrations at boot. P0 ships exactly one baseline migration and SHALL NOT
create any domain tables (foods, diary, plans, workouts, photos, or any master-spec §5 table).

#### Scenario: fresh boot applies the baseline exactly once

- **WHEN** the API starts against an empty `./data/`
- **THEN** the baseline migration is recorded in `__drizzle_migrations` exactly once, the database
  carries zero domain tables, and WAL sidecar files exist

### Requirement: Dashboard shell with placeholder pages

The web app SHALL ship an installable PWA dashboard shell whose bottom navigation exposes exactly
four placeholder pages — Diary, Recipes, Plans, Progress — with `/` redirecting to the diary. The
service worker SHALL NOT answer for `/mcp` or `/trpc`.

#### Scenario: placeholder navigation renders

- **WHEN** the dashboard is opened in a browser
- **THEN** the four nav entries are present and each page shows placeholder content only

#### Scenario: API responses stay uncached

- **WHEN** the PWA service worker is configured
- **THEN** `/mcp` and `/trpc` are denylisted from its navigation fallback

### Requirement: Container deployment

The repo SHALL provide a multi-arch Dockerfile (linux/amd64 and linux/arm64 via buildx) and a
`docker-compose.yml` that builds the image, serves the dashboard and `/mcp` on host port 8091,
and persists all state under a single `./data` volume.

#### Scenario: compose serves the app

- **WHEN** `docker compose up -d --build` completes on the host
- **THEN** the dashboard answers on `http://localhost:8091` and `scripts/verify-mcp.sh
  http://localhost:8091` passes from the host

### Requirement: Continuous integration

The repo SHALL carry a CI workflow that runs the Biome lint gate, the vitest suite, and the full
build on every push and pull request.

#### Scenario: workflow stages

- **WHEN** CI triggers on a push or pull request
- **THEN** lint, test, and build all execute (and pass on a green tree)

### Requirement: License and documentation

The repo SHALL be licensed AGPL-3.0 using the canonical gnu.org text with an SPDX header block
(`SPDX-License-Identifier: AGPL-3.0`, `Copyright (c) 2026 gavdevs`), and SHALL ship a README
describing what HealthForge is, its architecture, quick start via `pnpm install` / `pnpm dev` /
`docker compose up`, and a link to the master spec.

#### Scenario: canonical license present

- **WHEN** the LICENSE file is compared against https://www.gnu.org/licenses/agpl-3.0.txt
- **THEN** the body text is byte-identical beneath the project header block

#### Scenario: no secrets committed

- **WHEN** the repository history is inspected
- **THEN** only `.env.example` is present — no `.env`, keys, or tokens are ever committed
