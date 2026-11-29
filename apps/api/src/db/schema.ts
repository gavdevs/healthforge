// Domain tables arrive with P1+ (foods, diary_entries, nutrition_plans,
// workout_plans, …) per the master spec §5 — drizzle conventions: auto-increment
// integer ids, timestamp_ms columns, JSON-mode text, partial unique indexes for
// "one active". P0 ships the migration machinery with an empty baseline only.
export {};
