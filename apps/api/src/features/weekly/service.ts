// The weekly review surface (FR-9): assembles DB data into the shared
// engine's deterministic summary, plus the light mid-week companions —
// get_day_status nudge codes (Almanac pattern, §6) and the
// get_next_best_action onboarding report. Only components that exist feed
// the summary: diary, weight, plans, time-off, workouts — and, since P6,
// the water/fasting roll-ups (assembly only; the engine never sees them).

import type {
  DayFastStatus,
  DayWaterStatus,
  FastingWeekRollup,
  MacroTargets,
  NutritionPlanView,
  TimeOffWindowView,
  WaterWeekRollup,
  WorkoutsSummaryBlock,
} from '@healthforge/shared/schemas';
import {
  addDays,
  computeWeeklySummary,
  type DayIntake,
  dailyTargetsFor,
  diffDays,
  todayKey,
  type WeeklyEngineOutput,
} from '@healthforge/shared/utils';
import { eq } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { diaryEntries, weightEntries } from '../../db/schema';
import { getActiveNutritionPlan } from '../plans/service';
import { getEngineConfig, getTrendConfig } from '../settings/service';
import { listTimeOffWindows } from '../timeoff/service';
import {
  dayFastStatus,
  dayWaterStatus,
  fastingWeekRollup,
  waterWeekRollup,
} from '../trackers/service';
import { workoutsSummaryBlock } from '../workouts/service';

export interface WeeklySummaryOptions {
  /** pinned in tests; defaults to the server-local today */
  today?: string | undefined;
  /** defaults to the engine config's windowDays (14) */
  windowDays?: number | undefined;
  /** signed kg/week — overrides the active plan's rateGoal when provided */
  rateGoalKgPerWeek?: number | null | undefined;
}

export interface WeeklySummaryPayload extends WeeklyEngineOutput {
  timezone: string;
  /** server-local wall clock, ISO with offset — anchor "today" from this */
  nowLocal: string;
  activePlan: NutritionPlanView | null;
  /**
   * The workout half of the review (FR-10): sessions done vs planned in the
   * active workout plan's current week. Summary-surface assembly — the
   * engine's intake/weight math never sees workout data (P3 non-goal).
   */
  workouts: WorkoutsSummaryBlock;
  /**
   * The P6 roll-ups over the 7-day review week (the P2 card's deferred
   * piece): water avg vs goal and the week's fasting windows. Same rule —
   * assembly only, the engine's math never sees them.
   */
  water: WaterWeekRollup;
  fasting: FastingWeekRollup;
}

export function serverTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function nowLocalIso(): string {
  // naked local time is the app's convention (§6 craft notes): the day
  // rolls over at midnight server-local; "Z" would be a different day
  const tz = serverTimezone();
  const now = new Date();
  const offMin = -now.getTimezoneOffset();
  const sign = offMin >= 0 ? '+' : '-';
  const abs = Math.abs(offMin);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  const local = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);
  return `${local.replace(/\//g, '-')}${sign}${hh}:${mm}`;
}

export function intakeBetween(db: Db, from: string, to: string): Record<string, DayIntake> {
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
  for (const r of rows) {
    out[r.date] = { kcal: r.kcal, proteinG: r.proteinG, carbsG: r.carbsG, fatG: r.fatG };
  }
  return out;
}

export async function weeklySummary(
  db: Db,
  opts: WeeklySummaryOptions = {},
): Promise<WeeklySummaryPayload> {
  const config = await getEngineConfig(db);
  const trend = await getTrendConfig(db);
  const today = opts.today ?? todayKey();
  const windowDays = opts.windowDays ?? config.windowDays;
  const windowStart = addDays(today, -(windowDays - 1));

  const intake = intakeBetween(db, windowStart, today);
  const weightRows = await db
    .select({ date: weightEntries.date, kg: weightEntries.kg })
    .from(weightEntries);
  const weighIns = weightRows
    .filter((w) => w.date <= today)
    .map((w) => ({ date: w.date, kg: w.kg }));
  const timeOff = await listTimeOffWindows(db);
  const activePlan = getActiveNutritionPlan(db);

  const summary = computeWeeklySummary({
    today,
    windowDays,
    adherenceDays: 7,
    intakeByDay: intake,
    weighIns,
    trendHalfLifeDays: trend.halfLifeDays,
    timeOff,
    activePlan,
    rateGoalKgPerWeekOverride: opts.rateGoalKgPerWeek ?? null,
    config,
  });

  return {
    ...summary,
    timezone: serverTimezone(),
    nowLocal: nowLocalIso(),
    activePlan,
    workouts: workoutsSummaryBlock(db, today),
    // the review week is the adherence week (7 days ending today)
    water: await waterWeekRollup(db, addDays(today, -6), today),
    fasting: await fastingWeekRollup(db, addDays(today, -6), today),
  };
}

// ---- get_day_status (nudge codes with severities, §6 craft notes) ----

export type NudgeSeverity = 'low' | 'medium' | 'high';

export interface NudgeCode {
  code: 'low_intake_today' | 'stale_weight_log' | 'no_active_plan';
  severity: NudgeSeverity;
  detail: string;
}

export interface DayStatusPayload {
  today: string;
  timezone: string;
  nowLocal: string;
  date: string;
  planName: string | null;
  targets: MacroTargets | null;
  totals: DayIntake & { entryCount: number };
  lastWeighIn: { date: string; kg: number } | null;
  /** P6: the day's water against the goal (FR-7's chat surface) */
  water: DayWaterStatus;
  /** P6: the running fast, if one is open (FR-6's chat surface, AC2) */
  fast: DayFastStatus | null;
  codes: NudgeCode[];
}

export async function dayStatus(db: Db, date?: string): Promise<DayStatusPayload> {
  const day = date ?? todayKey();
  const plan = getActiveNutritionPlan(db);
  const targets = plan !== null ? dailyTargetsFor(plan, day) : null;

  const totalsRow = db.$client
    .prepare(
      `SELECT COALESCE(SUM(kcal), 0) AS kcal, COALESCE(SUM(protein_g), 0) AS proteinG,
              COALESCE(SUM(carbs_g), 0) AS carbsG, COALESCE(SUM(fat_g), 0) AS fatG, COUNT(*) AS c
       FROM diary_entries WHERE date = ?`,
    )
    .get(day) as { kcal: number; proteinG: number; carbsG: number; fatG: number; c: number };

  // latest overall weigh-in at or before `day`
  const allWeights = await db
    .select({ date: weightEntries.date, kg: weightEntries.kg })
    .from(weightEntries);
  const lastWeighIn =
    [...allWeights]
      .filter((w) => w.date <= day)
      .sort((a, b) => a.date.localeCompare(b.date))
      .at(-1) ?? null;

  const codes: NudgeCode[] = [];
  const totals = {
    kcal: totalsRow.kcal,
    proteinG: totalsRow.proteinG,
    carbsG: totalsRow.carbsG,
    fatG: totalsRow.fatG,
    entryCount: totalsRow.c,
  };

  if (targets === null) {
    codes.push({
      code: 'no_active_plan',
      severity: 'low',
      detail: 'no active nutrition plan — intake shows against nothing; discuss and push a plan',
    });
  } else if (totals.kcal < 0.7 * targets.kcal) {
    const fraction = totals.kcal / targets.kcal;
    codes.push({
      code: 'low_intake_today',
      severity: fraction < 0.3 ? 'high' : fraction < 0.5 ? 'medium' : 'low',
      detail: `logged ${Math.round(totals.kcal)} of the plan's ${Math.round(targets.kcal)} kcal (${Math.round(fraction * 100)}%) — weigh this against the time of day before nudging`,
    });
  }

  if (lastWeighIn === null) {
    codes.push({
      code: 'stale_weight_log',
      severity: 'high',
      detail: 'no weigh-ins recorded yet — the trend line needs a baseline',
    });
  } else {
    const daysSince = diffDays(day, lastWeighIn.date);
    if (daysSince > 3) {
      codes.push({
        code: 'stale_weight_log',
        severity: daysSince > 14 ? 'high' : daysSince > 7 ? 'medium' : 'low',
        detail: `last weigh-in was ${daysSince} days ago (${lastWeighIn.date})`,
      });
    }
  }

  return {
    today: todayKey(),
    timezone: serverTimezone(),
    nowLocal: nowLocalIso(),
    date: day,
    planName: plan !== null ? (plan.name ?? `Plan ${plan.id}`) : null,
    targets,
    totals,
    lastWeighIn: lastWeighIn !== null ? { date: lastWeighIn.date, kg: lastWeighIn.kg } : null,
    water: await dayWaterStatus(db, day),
    fast: await dayFastStatus(db),
    codes,
  };
}

// ---- get_next_best_action (onboarding, §6 craft notes) ----

export interface NextBestActionPayload {
  nextAction: 'log_baseline_weight' | 'log_first_meals' | 'push_first_plan' | 'weekly_review';
  why: string;
  suggestedTools: string[];
  /** true when the Sunday loop has everything it needs */
  ready: boolean;
  today: string;
  timezone: string;
}

export async function nextBestAction(db: Db): Promise<NextBestActionPayload> {
  const weightCount = (
    db.$client.prepare('SELECT COUNT(*) AS c FROM weight_entries').get() as { c: number }
  ).c;
  const diaryCount = (
    db.$client.prepare('SELECT COUNT(*) AS c FROM diary_entries').get() as { c: number }
  ).c;
  const plan = getActiveNutritionPlan(db);
  const base = { today: todayKey(), timezone: serverTimezone() };

  if (weightCount === 0) {
    return {
      ...base,
      nextAction: 'log_baseline_weight',
      why: 'no weigh-ins yet — the trend line and the expenditure engine both need a baseline',
      suggestedTools: ['log_weight'],
      ready: false,
    };
  }
  if (diaryCount === 0) {
    return {
      ...base,
      nextAction: 'log_first_meals',
      why: 'no food logged yet — search a food the user just ate and log it so the engine sees real intake',
      suggestedTools: ['search_foods', 'log_food'],
      ready: false,
    };
  }
  if (plan === null) {
    return {
      ...base,
      nextAction: 'push_first_plan',
      why: 'weight and intake are logging; no active plan yet — read the summary, discuss targets, push the first weekly plan',
      suggestedTools: ['get_weekly_summary', 'push_nutrition_plan'],
      ready: false,
    };
  }
  return {
    ...base,
    nextAction: 'weekly_review',
    why: 'tracker is live with an active plan — run the Sunday review: read the summary, discuss the adjustment, push next week on confirmation',
    suggestedTools: ['get_weekly_summary', 'push_nutrition_plan'],
    ready: true,
  };
}

export type { TimeOffWindowView };
