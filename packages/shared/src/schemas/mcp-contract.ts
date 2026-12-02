// P15: the MCP write contract as data (D-v2-5). One row per tool on the v1
// coach surface — effect class, the confirmation the tool demands, its
// idempotency/retry behavior, and its refusal boundaries. The MCP initialize
// instructions block projects from this table (apps/api/src/mcp/server.ts), so
// the block, docs/mcp-write-contract.md and the tests cannot drift apart.
//
// Lives in shared code because the shape is contract, not implementation: the
// web surface and future surfaces read the same rows.

/**
 * What a call does to state:
 * - `read` — no write, ever.
 * - `write` — creates or updates rows the owner can undo from the UI.
 * - `destructive` — archives or closes something (history preserved, but the
 *   active state changes); demands an explicit `confirm: true`.
 */
export type ToolEffectClass = 'read' | 'write' | 'destructive';

/**
 * The confirmation a tool demands before it acts:
 * - `none` — acts on the call.
 * - `dry_run` — supports `dry_run: true` to preview without writing.
 * - `confirm` — requires `confirm: true` in the schema; omission refuses.
 */
export type ToolConfirmationDemand = 'none' | 'dry_run' | 'confirm';

export interface ToolContractRow {
  /** registered MCP tool name — exactly one row per registered tool */
  tool: string;
  effectClass: ToolEffectClass;
  confirmation: ToolConfirmationDemand;
  /** retry behavior, stated the way the instructions block quotes it */
  retry: string;
  /** one line: what the tool never does (the refusal boundary) */
  neverDoes: string;
}

/**
 * The v1 surface's 19 base tools (the mealforge bridge appends 2 more when
 * configured; those rows live in the API beside their registration). Order
 * follows the surface's own grouping.
 */
export const TOOL_CONTRACTS: ToolContractRow[] = [
  // ---- app info ----
  {
    tool: 'get_app_info',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes: 'never serves a photo URL — progress photos are unreachable over MCP by design',
  },
  // ---- nutrition plan lifecycle ----
  {
    tool: 'push_nutrition_plan',
    effectClass: 'write',
    confirmation: 'dry_run',
    retry:
      'NOT retry-safe: a repeat archives the previous active plan and inserts a new row — push only on explicit confirmation; dry_run: true previews the archive + incoming row without writing',
    neverDoes: 'never invents targets — the numbers come from the owner-confirmed proposal',
  },
  {
    tool: 'get_active_nutrition_plan',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes: 'never fabricates a plan when none is active — it answers plan: null',
  },
  {
    tool: 'get_nutrition_plans',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes: 'never edits history — completed plans are read-only rows',
  },
  {
    tool: 'complete_nutrition_plan',
    effectClass: 'destructive',
    confirmation: 'confirm',
    retry:
      'requires confirm: true — a bare call refuses (it would archive the active plan; history preserved); a completed plan cannot be re-completed',
    neverDoes: 'never deletes a plan — completing archives the active one and preserves history',
  },
  // ---- workout plan lifecycle ----
  {
    tool: 'push_workout_plan',
    effectClass: 'write',
    confirmation: 'dry_run',
    retry:
      'NOT retry-safe: a repeat archives the previous active block and inserts a new row — push only on explicit confirmation; dry_run: true previews the archive + incoming block without writing',
    neverDoes: 'never invents exercises or loads — an unknown exerciseId is refused, not guessed',
  },
  {
    tool: 'get_active_workout_plan',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes: 'never logs a session — actual sets are logged in the web app only',
  },
  {
    tool: 'complete_workout_plan',
    effectClass: 'destructive',
    confirmation: 'confirm',
    retry:
      'requires confirm: true — a bare call refuses (it would archive the active block; history preserved); a completed block cannot be re-completed',
    neverDoes: 'never deletes a block — completing archives the active one and preserves history',
  },
  // ---- weekly review + status ----
  {
    tool: 'get_weekly_summary',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes:
      'never pushes a number on insufficient data — it says so instead of estimating from a partial week',
  },
  {
    tool: 'get_day_status',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes: 'never invents totals — empty trackers answer zero, not a guess',
  },
  {
    tool: 'get_next_best_action',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes: 'never infers onboarding state — it reports the next unmet step',
  },
  // ---- weight ----
  {
    tool: 'get_weight_trend',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes: 'never interpolates a weigh-in that was never logged into the entries',
  },
  {
    tool: 'log_weight',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'retries are safe — one per day; a repeat for the same date replaces it',
    neverDoes: 'never converts units or logs an unmentioned date',
  },
  // ---- foods ----
  {
    tool: 'search_foods',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes: "never invents a food that isn't in the results",
  },
  {
    tool: 'get_food',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat',
    neverDoes: 'never invents per-100g values — the row carries what was sourced',
  },
  {
    tool: 'lookup_barcode',
    effectClass: 'read',
    confirmation: 'none',
    retry: 'read-only — safe to repeat (a cache hit answers the repeat)',
    neverDoes:
      'never guesses a label on a miss — found: false offers a custom food or quick entry instead',
  },
  {
    tool: 'log_food',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'NOT retry-safe — a repeat double-logs; confirm the amount first',
    neverDoes:
      'never invents kcal or a quantity — no result, no number; a missing quantity refuses',
  },
  // ---- small trackers ----
  {
    tool: 'log_water',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'NOT retry-safe — a repeat adds another glass; confirm the amount first',
    neverDoes: "never logs an unmentioned date — it defaults to the server's today",
  },
  {
    tool: 'log_fast',
    effectClass: 'write',
    confirmation: 'none',
    retry:
      'start is idempotent — a repeat returns the running fast unchanged; end closes the open fast, and with none open it errors instead of inventing one',
    neverDoes: 'never fabricates a fast — no open fast, no end result',
  },
];

/**
 * P15: the mealforge bridge rows (registered only when MEALFORGE_URL is set).
 * Kept separate from TOOL_CONTRACTS so the bridge-off base block stays the
 * 19-tool surface; the every-tool-classified test asserts the union.
 */
export const BRIDGE_TOOL_CONTRACTS: ToolContractRow[] = [
  {
    tool: 'import_mealforge_recipe',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'retry-safe — a repeat re-syncs in place',
    neverDoes:
      'never guesses a mapping — the owner maps ingredient lines in the web Recipes section',
  },
  {
    tool: 'log_mealforge_recipe',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'NOT retry-safe — a repeat double-logs',
    neverDoes:
      'never logs an unmapped recipe — needs-mapping refuses with a pointer to the web mapping screen',
  },
];
