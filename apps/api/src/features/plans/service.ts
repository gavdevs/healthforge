// Nutrition plan lifecycle (FR-8): Coach pushes a weekly plan; exactly one
// active plan is enforced at the DB level (partial unique index); the
// previous active plan is archived in the same transaction and preserved in
// history with a per-day planned-vs-actual adherence overlay.

import type {
  MacroTargets,
  NutritionPlanView,
  PerDayTargets,
  PlanCompletionReason,
  PlanPushSource,
  PushNutritionPlanInput,
} from '@healthforge/shared/schemas';
import { PLAN_COMPLETION_REASONS } from '@healthforge/shared/schemas';
import {
  type AdherenceRow,
  addDays,
  adherenceForRange,
  type DayIntake,
  dailyTargetsFor,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { nutritionPlans } from '../../db/schema';

interface PlanRow {
  id: number;
  name: string | null;
  status: string;
  week_start: string;
  targets: unknown;
  per_day: unknown;
  protein_floor_g: number | null;
  rate_goal_kg_per_week: number | null;
  rationale: string;
  pushed_by: string;
  // raw better-sqlite3 reads return epoch ms; drizzle's typed selects give
  // Dates — rowToView accepts both
  completed_at: number | Date | null;
  completed_reason: string | null;
  created_at: number | Date;
}

function parseJson<T>(value: unknown, fallback: T, planId: number): T {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      console.warn(`[plans] plan ${planId} has an unparseable JSON column — using defaults`);
      return fallback;
    }
  }
  return (value ?? fallback) as T;
}

function asMs(value: number | Date | null): number | null {
  if (value === null) return null;
  return typeof value === 'number' ? value : value.getTime();
}

/**
 * A stored reason is read back only if a writer could have written it. An
 * unknown string means someone bypassed the service with raw SQL; the honest
 * answer to "why" is then "not recorded", not the stray text.
 */
function asCompletionReason(value: string | null): PlanCompletionReason | null {
  if (value === null) return null;
  const known = (PLAN_COMPLETION_REASONS as readonly string[]).includes(value);
  if (!known) console.warn(`[plans] unknown completed_reason "${value}" — reporting no reason`);
  return known ? (value as PlanCompletionReason) : null;
}

function rowToView(row: PlanRow): NutritionPlanView {
  const targets = parseJson<MacroTargets>(
    row.targets,
    { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    row.id,
  );
  const perDay = parseJson<PerDayTargets>(row.per_day, {}, row.id);
  return {
    id: row.id,
    name: row.name,
    status: row.status === 'active' ? 'active' : 'completed',
    weekStart: row.week_start,
    targets,
    perDay,
    proteinFloorG: row.protein_floor_g,
    rateGoalKgPerWeek: row.rate_goal_kg_per_week,
    rationale: row.rationale,
    pushedBy: row.pushed_by as PlanPushSource,
    createdAt: asMs(row.created_at) ?? 0,
    completedAt: asMs(row.completed_at),
    completedReason: asCompletionReason(row.completed_reason),
  };
}

const PLAN_COLUMNS =
  'id, name, status, week_start, targets, per_day, protein_floor_g, rate_goal_kg_per_week, rationale, pushed_by, completed_at, completed_reason, created_at';

function planRows(
  db: Db,
  where: string,
  params: unknown[],
  order: string,
  limit: number,
): PlanRow[] {
  return db.$client
    .prepare(`SELECT ${PLAN_COLUMNS} FROM nutrition_plans WHERE ${where} ORDER BY ${order} LIMIT ?`)
    .all(...params, limit) as PlanRow[];
}

export function getActiveNutritionPlan(db: Db): NutritionPlanView | null {
  const rows = planRows(db, `status = 'active'`, [], 'created_at DESC', 1);
  const row = rows[0];
  return row !== undefined ? rowToView(row) : null;
}

/**
 * The most recently archived plan — what the diary names when no plan is
 * active and the day falls back to settings goals. Ordered by the completion
 * stamp (rows completed before 0019 have one), then by creation so a NULL
 * `completed_at` never wins the tie.
 */
export function getLastCompletedPlan(db: Db): NutritionPlanView | null {
  const rows = planRows(
    db,
    `status = 'completed'`,
    [],
    'completed_at IS NULL, completed_at DESC, created_at DESC',
    1,
  );
  const row = rows[0];
  return row !== undefined ? rowToView(row) : null;
}

export async function getNutritionPlans(db: Db, limit: number): Promise<NutritionPlanView[]> {
  const rows = planRows(db, '1=1', [], 'created_at DESC', limit);
  return rows.map(rowToView);
}

export async function getPlanById(db: Db, id: number): Promise<NutritionPlanView | null> {
  const rows = planRows(db, 'id = ?', [id], 'created_at DESC', 1);
  const row = rows[0];
  return row !== undefined ? rowToView(row) : null;
}

/**
 * Push a weekly plan (FR-8). Archives the currently-active plan (preserved
 * in history) and inserts the new one as active, in one transaction — the
 * partial unique index is the hard guarantee that only one is ever active.
 */
export async function pushNutritionPlan(
  db: Db,
  input: PushNutritionPlanInput,
  pushedBy: PlanPushSource,
): Promise<{ plan: NutritionPlanView; archived: NutritionPlanView | null }> {
  const prior = getActiveNutritionPlan(db);

  // one synchronous transaction (better-sqlite3): archive the prior active
  // plan, insert the new one — the partial unique index is the hard
  // one-active guarantee, and both moves land or neither does
  const now = new Date();
  const newId = db.transaction((tx) => {
    if (prior !== null) {
      // reason: this archive is the push's own doing, never an explicit close
      tx.update(nutritionPlans)
        .set({
          status: 'completed',
          completedAt: now,
          completedReason: 'push',
          updatedAt: now,
        })
        .where(and(eq(nutritionPlans.id, prior.id), eq(nutritionPlans.status, 'active')))
        .run();
    }
    const rows = tx
      .insert(nutritionPlans)
      .values({
        name: input.name ?? null,
        status: 'active',
        weekStart: input.weekStart,
        targets: input.targets,
        perDay: input.perDay,
        proteinFloorG: input.proteinFloorG ?? null,
        rateGoalKgPerWeek: input.rateGoalKgPerWeek ?? null,
        rationale: input.rationale,
        pushedBy,
      })
      .returning({ id: nutritionPlans.id })
      .all();
    return rows[0]?.id;
  });
  if (newId === undefined) {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'plan insert returned no row' });
  }
  const plan = await getPlanById(db, newId);
  if (plan === null) {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'plan vanished after insert' });
  }
  return { plan, archived: prior };
}

/**
 * Close out a plan week (FR-8). Omitted id resolves to the active plan;
 * completing an already-completed plan is an explicit error, not a no-op —
 * Coach should push the next plan instead. `reason` names the surface that
 * asked ('manual' from the web, 'mcp' from Coach) and is stored with the row,
 * so "no active plan" always answers *why* and *from where*.
 */
export async function completeNutritionPlan(
  db: Db,
  id: number | null | undefined,
  reason: PlanCompletionReason,
): Promise<NutritionPlanView> {
  const plan =
    id !== null && id !== undefined ? await getPlanById(db, id) : getActiveNutritionPlan(db);
  if (plan === null) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message:
        id !== null && id !== undefined ? `plan ${id} not found` : 'no active plan to complete',
    });
  }
  if (plan.status !== 'active') {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `plan ${plan.id} is already completed — push the next week's plan instead`,
    });
  }
  const now = new Date();
  await db
    .update(nutritionPlans)
    .set({ status: 'completed', completedAt: now, completedReason: reason, updatedAt: now })
    .where(eq(nutritionPlans.id, plan.id));
  const completed = await getPlanById(db, plan.id);
  if (completed === null) {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'plan vanished after update' });
  }
  return completed;
}

// ---- adherence overlay (the plans history view, FR-8) ----

function intakeBetween(db: Db, from: string, to: string): Record<string, DayIntake> {
  const rows = db.$client
    .prepare(
      `SELECT date, SUM(kcal) AS kcal, SUM(protein_g) AS proteinG, SUM(carbs_g) AS carbsG, SUM(fat_g) AS fatG
       FROM diary_entries WHERE date >= ? AND date <= ? GROUP BY date`,
    )
    .all(from, to) as Array<{
    date: string;
    kcal: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
  }>;
  const out: Record<string, DayIntake> = {};
  for (const r of rows)
    out[r.date] = { kcal: r.kcal, proteinG: r.proteinG, carbsG: r.carbsG, fatG: r.fatG };
  return out;
}

/** Per-day planned-vs-actual for the plan's own week (7 rows). */
export function planWeekAdherence(
  db: Db,
  plan: NutritionPlanView,
  timeOff: ReadonlyArray<{ startDate: string; endDate: string; label: string }> = [],
): AdherenceRow[] {
  const days = Array.from({ length: 7 }, (_, i) => addDays(plan.weekStart, i));
  return adherenceForRange(days, plan, intakeBetween(db, days[0]!, days[6]!), timeOff);
}

/** The plan's targets for a date (null before weekStart) — diary goal source. */
export function planTargetsForDate(
  plan: NutritionPlanView | null,
  date: string,
): MacroTargets | null {
  return plan !== null ? dailyTargetsFor(plan, date) : null;
}
