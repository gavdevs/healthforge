# FatSecret — the third food source (P8)

FatSecret's Platform API is HealthForge's third live food source, next to USDA
FoodData Central and Open Food Facts. It is **optional and env-gated**: with no
keys the source does not exist at all (the live surface is byte-identical to
what shipped before it), and nothing else changes.

## Configuration

| Variable                  | Meaning                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FATSECRET_CLIENT_ID`     | OAuth 2.0 client id (empty = disabled; `FATSECRET_CLIENT_KEY` is accepted as an alias)                                                                               |
| `FATSECRET_CLIENT_SECRET` | OAuth 2.0 client secret (empty = disabled)                                                                                                                           |
| `FATSECRET_REGION`        | region sent with barcode lookups, default `US` (the Basic dataset)                                                                                                   |
| `FATSECRET_BASE`          | API host override (default `https://platform.fatsecret.com`)                                                                                                         |
| `FATSECRET_OAUTH_URL`     | token endpoint override (default `https://oauth.fatsecret.com/connect/token` — **not** the platform host; `platform.fatsecret.com/oauth/token` 302s to `/error/404`) |
| `FATSECRET_SEARCH_PATH`   | search path override (default `/rest/foods/search/v1`)                                                                                                               |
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
  answers `error 14: Missing scope: scope 'barcode'`. The barcode lane therefore
  stays **OFF first**; FatSecret answers honestly that the scope is missing
  instead of pretending to serve barcodes.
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
  token exchange shape, the v1 search / detail / barcode request shapes, the
  per-100 g preview parser, per-serving rescaling, the single-object JSON
  collapse, error 14 / 21 / HTML-page handling, and token caching.
- `apps/api/src/food-data-quality.test.ts` — three-source merge, the
  "keys unset ⇒ exactly the old two sections" check, cache-on-select of a
  FatSecret result, and the OFF → FatSecret barcode chain.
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

FatSecret's **native MCP server** is Premier-only. The owner's idea to give
Chef/Coach nutrition lookups over MCP needs either Premier Free (verification
required, includes MCP and unlimited calls) or the community MIT servers with
FatSecret's separate OAuth 1.0 consumer pair — a separate owner action and a
later card, not part of P8.
