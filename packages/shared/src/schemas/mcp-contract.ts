export interface ToolContractRow {
  tool: string;
  effectClass: 'read' | 'write' | 'destructive';
  confirmation: 'none' | 'dry_run' | 'confirm';
  retry: string;
  neverDoes: string;
}

const READ = 'safe to repeat';
const PUSH =
  'preview without writing; propose, then push on an explicit yes. NOT retry-safe: a push inserts a row';
const COMPLETE = 'archives the active plan, keeping history; a repeat refuses';

/** The Coach surface, in registration order. See docs/mcp-write-contract.md. */
export const TOOL_CONTRACTS: readonly ToolContractRow[] = [
  {
    tool: 'get_app_info',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'serves progress photos',
  },
  {
    tool: 'push_nutrition_plan',
    effectClass: 'write',
    confirmation: 'dry_run',
    retry: PUSH,
    neverDoes: 'invents targets',
  },
  {
    tool: 'get_active_nutrition_plan',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'substitutes a completed plan when none is active',
  },
  {
    tool: 'get_nutrition_plans',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'edits plan history',
  },
  {
    tool: 'complete_nutrition_plan',
    effectClass: 'destructive',
    confirmation: 'confirm',
    retry: COMPLETE,
    neverDoes: 'deletes plan history',
  },
  {
    tool: 'push_workout_plan',
    effectClass: 'write',
    confirmation: 'dry_run',
    retry: PUSH,
    neverDoes: 'accepts an unknown exercise ID',
  },
  {
    tool: 'get_active_workout_plan',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'logs actual sets',
  },
  {
    tool: 'get_last_exercise',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'fills a missing performance with a zero',
  },
  {
    tool: 'complete_workout_plan',
    effectClass: 'destructive',
    confirmation: 'confirm',
    retry: COMPLETE,
    neverDoes: 'deletes block history',
  },
  {
    tool: 'log_workout',
    effectClass: 'write',
    confirmation: 'confirm',
    retry:
      'dry_run previews, then writes once; a repeat is no second session and an occupied slot is never replaced',
    neverDoes: 'invents reps, load, tempo or a force value',
  },
  {
    tool: 'get_comparable_sets',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'falls back to another rig, another position, or the session you excluded',
  },
  {
    tool: 'list_exercises',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'invents a movement, setup or equipment token',
  },
  {
    tool: 'list_equipment',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'invents a stiffness for a band with no published rating',
  },
  {
    tool: 'band_force',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'measures a band, extrapolates past 3× rest, or reports kg',
  },
  {
    tool: 'get_exercise',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'invents instructions, a demo link or a set',
  },
  {
    tool: 'set_if_then_plan',
    effectClass: 'write',
    confirmation: 'confirm',
    retry: READ,
    neverDoes: 'touches a logged session, its sets or the plan',
  },
  {
    tool: 'coach_note',
    effectClass: 'write',
    confirmation: 'confirm',
    retry: READ,
    neverDoes: 'overwrites a logged set',
  },
  {
    tool: 'get_weekly_summary',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'suggests new targets on insufficient data',
  },
  {
    tool: 'get_day_status',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'invents totals',
  },
  {
    tool: 'get_next_best_action',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'advances onboarding state',
  },
  {
    tool: 'get_weight_trend',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'fabricates a weigh-in',
  },
  {
    tool: 'log_weight',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'retry-safe; same-day entry replaces',
    neverDoes: 'converts lb to kg or guesses a date',
  },
  {
    tool: 'search_foods',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'logs a search result',
  },
  {
    tool: 'get_food',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'invents per-100g values',
  },
  {
    tool: 'lookup_barcode',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'retry-safe; live hits cache, repeats reuse it',
    neverDoes: 'guesses a label on a miss or logs a meal',
  },
  {
    tool: 'create_custom_food',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'retry-safe by clientRef',
    neverDoes: 'invents per-100g values or micros',
  },
  {
    tool: 'create_food',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'retry-safe by clientRef',
    neverDoes: 'invents per-100g values or micros',
  },
  {
    tool: 'update_food',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'retry-safe',
    neverDoes: 'rewrites clientRef or drops a stored citation',
  },
  {
    tool: 'list_foods',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'writes or fetches live sources',
  },
  {
    tool: 'set_food_favorite',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'retry-safe',
    neverDoes: "changes a food's nutrition",
  },
  {
    tool: 'get_food_portions',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'invents a portion size',
  },
  {
    tool: 'log_food',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'NOT retry-safe; repeat double-logs, confirm amount first',
    neverDoes: 'guesses kcal or quantity',
  },
  {
    tool: 'get_diary_day',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'sums the day without its entries',
  },
  {
    tool: 'delete_diary_entry',
    effectClass: 'destructive',
    confirmation: 'confirm',
    retry: 'repeat deletes nothing',
    neverDoes: 'deletes a row the user has not seen',
  },
  {
    tool: 'log_water',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'NOT retry-safe; repeat adds a glass, confirm amount first',
    neverDoes: 'guesses an amount or date',
  },
  {
    tool: 'log_fast',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'start is idempotent; end errors with none open',
    neverDoes: 'invents a fast to end',
  },
  {
    tool: 'get_band_ladder',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'writes progression into a plan',
  },
  {
    tool: 'get_workout_session',
    effectClass: 'read',
    confirmation: 'none',
    retry: READ,
    neverDoes: 'invents a set, a load, or a duration the session never recorded',
  },
];

export const BRIDGE_TOOL_CONTRACTS: readonly ToolContractRow[] = [
  {
    tool: 'import_mealforge_recipe',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'retry-safe; re-syncs in place',
    neverDoes: 'guesses a mapping or rewrites logged history',
  },
  {
    tool: 'log_mealforge_recipe',
    effectClass: 'write',
    confirmation: 'none',
    retry: 'NOT retry-safe; repeat double-logs',
    neverDoes: 'logs an unmapped recipe',
  },
];
