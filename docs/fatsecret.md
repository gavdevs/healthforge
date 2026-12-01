# FatSecret — the first food source (P8, promoted by P9)

FatSecret's Platform API is HealthForge's **first** live food source since P9
(owner decision 2026-12-01: FatSecret is the first source of truth, USDA and
Open Food Facts are backups). It is **optional and env-gated**: with no keys the
source does not exist at all (the live surface is byte-identical to what shipped
before it), and nothing else changes.

## Configuration

| Variable                  | Meaning                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FATSECRET_CLIENT_ID`     | OAuth 2.0 client id (empty = disabled; `FATSECRET_CLIENT_KEY` is accepted as an alias)                                                                               |
| `FATSECRET_CLIENT_SECRET` | OAuth 2.0 client secret (empty = disabled)                                                                                                                           |
| `FATSECRET_REGION`        | region sent with barcode lookups, default `US` (the Basic dataset)                                                                                                   |
| `FATSECRET_BASE`          | API host override (default `https://platform.fatsecret.com`)                                                                                                         |
| `FATSECRET_OAUTH_URL`     | token endpoint override (default `https://oauth.fatsecret.com/connect/token` — **not** the platform host; `platform.fatsecret.com/oauth/token` 302s to `/error/404`) |
| `FATSECRET_SEARCH_PATH`   | search path override (default `/rest/foods/search/v3`; set `/rest/foods/search/v1` for a Basic-only key)                                                             |
| `FATSECRET_TIMEOUT_MS`    | per-request timeout, default 3000                                                                                                                                    |

Both key halves must be present; a half-configured pair is treated as disabled,
not as a broken source. Keys go in the deploy `.env` beside the compose file —
never in the repo, a fixture, or a test.

## What the Basic tier actually allows (probed live 2026-11-30)

Everything below was confirmed against a real Basic account, not inferred from
the docs (which are ambiguous about which versions need which scope):

- **Auth:** `POST https://oauth.fatsecret.com/connect/token`, HTTP Basic
  `client_id:client_secret`, form body
  `grant_type=client_credentials&scope=basic` → `{access_token, token_type,
  expires_in}` (24 h). The token host is **not** the API host.
- **Search:** only **v1** answers on Basic.
  `GET /rest/foods/search/v1?search_expression=…&max_results=8&format=json`
  → `{foods:{food:[{food_id, food_name, food_type, brand_name?,
  food_description, food_url}]}}`. v2+ answer
  `error 14: Missing scope: scope 'premier'`, so the default path is v1.
  `foods.food` is an **array inside an object** (and collapses to a bare object
  for a single hit) — both shapes are handled.
- **`food_description`** carries a compact preview:
  `Per 100g - Calories: 21kcal | Fat: 0.16g | Carbs: 4.37g | Protein: 0.79g`.
  That is parsed into a per-100 g _preview_ (kcal/fat/carbs/protein); a
  serving-based description (`Per 1/2 cup`) is not per-100 g and is deliberately
  not parsed. The authoritative vector always comes from the detail call.
- **Detail (cache-on-select):** `GET /rest/food/v3?food_id=…` → `food.servings.
  serving[]`, each with `serving_description`, `metric_serving_amount/unit`,
  calories, carbohydrate, protein, fat, saturated/poly/monounsaturated fat,
  cholesterol, sodium (mg), potassium (mg), fiber, sugar, vitamin_a/c, calcium,
  iron.
- **Barcode:** `food.find_id_for_barcode` is **Premier-scoped**. On Basic the
  token itself cannot even request the `barcode` scope (HTTP 400), and the API
  answers `error 14: Missing scope: scope 'barcode'`. That is why OFF came first
  before Premier — see the Premier section below for the order that stands now.
- **IP whitelist:** OAuth 2.0 tokens are only issued to (and API calls only
  accepted from) IPs listed on the application. A non-whitelisted egress sees
  `error 21: Invalid IP address detected: '<ip>'`. This is per-account and per
  IP — a home connection with a dynamic IP is a moving target; whitelist the
  stable server (Isengard) and run the instance there.
- **Errors are HTTP 200 JSON**: `{error:{code,message}}` (codes seen live: 2
  missing oauth param, 8 invalid signature, 9 invalid access token, 13
  undecodable token, 14 missing scope, 21 invalid IP, 101 API not resolved).
  Some paths additionally answer HTTP 200 with an HTML "Platform Error" page
  carrying a Request ID; the client sniffs that page before parsing and reports
  it as a failure.
- **Attribution is mandatory on Basic** — the app carries a "Data sources" block
  on the Data page crediting fatsecret, USDA FDC, and Open Food Facts.

## Premier Free (granted 2026-12-01) — what changed in P9

FatSecret provisioned Premier Free on the existing key. Re-probed live from the
dev box the same day (values never printed; read from the deploy `.env`):

- **Token scopes.** `scope=premier barcode` → `barcode premier`. Premier features
  ride on `premier`: `basic autocomplete` and `basic categories` answer
  `400 invalid_scope`, so they are _not_ scopes. The adapter now asks for
  `premier barcode` on every token request (`scope=basic` was the one-line bug
  that kept the barcode leg failing open).
- **Barcode.** `food.find_id_for_barcode&barcode=5449000000996` →
  `{"food_id":"1477908"}` (Coca-Cola Classic), with the full serving vector in
  the barcode response. The Basic-tier `error 14 Missing scope: barcode` is gone.
- **Barcode is now the first hop (owner decision, 2026-12-01).** _"I think fat
  secret should be first source of truth and usda and other api are backups
  essentially."_ The chain is local cache → **FatSecret GTIN-13** → Open Food
  Facts only when FatSecret has no answer. OFF-first existed only because the
  barcode rung needed Premier; that is no longer true, and FatSecret's US
  packaged-food coverage is the better first hop. USDA is not a barcode source
  at all.
- **Source order for text search is the same law:** sections come back
  `fatsecret`, `usda`, `off`, and the merged list sorts by source rank
  (`fatsecret 0, usda 1, off 2`), then by rows that carry nutrition before empty
  ones, then by each API's own order. Provenance stays a badge on the row. See
  `docs/sources-and-weighting.md`.
- **Search version — v3 is now the default.** v2/v3 answered on the Premier key
  and return `servings`, where v1 returns only `food_description`. Across a
  4-query × 5-row sample, **0 of 20 v1 rows** carried a per-100 g value (every
  description was serving-basis — "Per 1 can" — which the app deliberately never
  rescales) while **18 of 20 v3 rows** carried a gram/oz serving that maps. So
  v3 gives search rows real per-100 g values, named portions and micros, and the
  P12 "+ portions" expand no longer needs a detail call. `food.get` stays the
  authority on selection: the v3 search payload is the search-page serving subset
  (often one serving, sometimes `ml`-only, where no gram basis exists — the
  fixture `fatsecret-search-ml.json` pins that honest gap). v1 is still reachable
  through `FATSECRET_SEARCH_PATH` for a Basic-only key.
- **Barcode resolution (server + web + MCP)** is one procedure:
  `resolveBarcode` in `features/foods/service.ts` (cache → FatSecret GTIN-13 →
  OFF), shared by `foods.lookupBarcode`, MCP `lookup_barcode`, and therefore the
  web scan button and the typed field. A hit is cached immediately (the code is
  the identity), so the next scan is a zero-network hop; a miss returns an honest
  note offering a custom food.

Attribution stays mandatory and unchanged: the Data page credit block (P8) is
still accurate on Premier.

## What the adapter does (`apps/api/src/features/foodapi/fatsecret.ts`)

- One OAuth 2.0 token per process, cached until a minute before `expires_in`
  elapses and shared across concurrent searches; a 401 / `error 13` invalidates
  and retries once.
- Search → preview drafts (`provenance: 'label'`, per-100 g preview from
  `food_description` when it is per-100 g).
- Detail → the full per-100 g vector: each serving is rescaled by
  `100 / metric_serving_amount` (`g`, or `oz` at 28.3495 g/oz; `ml` servings are
  ignored rather than guessed). Canonical micro keys (`potassium`, `calcium`,
  `iron`, `vitamin-c`, `saturated-fat`, …) merge into the day's micro totals;
  anything else keeps a `fatsecret:` key. Provenance is always `label`
  (spec §2.1): FatSecret is label-tier data whether the food is Brand or
  Generic.
- Every attempt lands in the shared external-call log (`source: 'fatsecret'`).

## Verification in this repo

- `apps/api/src/features/foodapi/fatsecret.test.ts` — mock-server tests for the
  token exchange shape (`scope=premier barcode`), the v3 default search and the
  v1 override, the detail / barcode request shapes, the
  per-100 g preview parser, per-serving rescaling, the single-object JSON
  collapse, error 14 / 21 / HTML-page handling, and token caching.
- `apps/api/src/food-data-quality.test.ts` — three-source merge in section order
  (`fatsecret`, `usda`, `off`), the "keys unset ⇒ exactly the old two sections"
  check, cache-on-select of a FatSecret result, and the FatSecret → OFF barcode
  chain (FatSecret queried first, OFF only on a miss or a nutrition-less product).
- `apps/web/src/routes/-recipes.mapping.test.tsx` — the mapping sheet's live
  prefill + cache-on-tap path (the fresh-install bug report).

CI never calls the live API. The probe recorded above came from the dev box with
the owner's credential: the first two searches answered real payloads, and later
ones answered `error 21` — the account's whitelist covers the deploy host, not
this box's rotating home egress. The lane therefore degrades to a named,
actionable reason instead of a silent failure, which is exactly the behaviour
the fixture tests pin. The whitelisted deploy host is where a live three-source
probe can run end to end (`RUN_LIVE_API_TESTS=1` plus the keys in the
environment runs `food-data-quality.test.ts`'s live case, which skips in CI).

## Not built here (deliberately)

FatSecret's **native MCP server** is not used. It authenticates per human seat
(invitation email, a password set by the seat holder, interactive OAuth sign-in)
and is read-only with no recipe search — wrong for two server-side bots. The
owner chose option B on 2026-12-01: HealthForge's own MCP is the agents' single
nutrition surface, with FatSecret reached server-side through the REST adapter
documented here. See `docs/nutrition-surface-for-agents.md`.
