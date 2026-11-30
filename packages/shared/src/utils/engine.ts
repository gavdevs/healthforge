// The deterministic weekly engine (master spec §7). Pure functions, no IO and
// no wall clock: the caller slices the data and passes `today` in. The API
// service, the MCP tools, and the tests all import this exact implementation
// (the spec §4 "engine module" pattern, like the P1 trend math).
//
// Energy-balance identity (MacroFactor's documented math, §2.5):
//   expenditure ≈ meanDailyIntake − (ΔtrendWeight × tissueEnergyDensity) / windowDays
// The Δ-term's divisor is the trend span actually covered by weight data —
// with a full window it is exactly `windowDays` (the spec formula); with less
// coverage the correction is scaled honestly instead of diluted.
//
// Guardrails (Carbon-derived, §7): ±300/day adjustment cap, hard calorie
// floor, 80% completeness gate, 1%/week rate ceiling, adherence-neutrality by
// construction (nothing in these functions sees plan compliance — only actual
// intake and actual weight), and time-off windows excluded from averages.
// Every constant arrives as EngineConfig tunables (defaults, not claims).

import type { EngineConfig } from '../schemas/engine';
import type { MacroTargets, NutritionPlanView, PerDayTargets } from '../schemas/plans';
import type { TimeOffWindowView } from '../schemas/timeoff';
import { addDays, diffDays } from './dates';
import {
  computeWeightTrend,
  trendRateKgPerWeek,
  type WeighIn,
  type WeightTrendPoint,
} from './trendWeight';

export type EngineFlagCode =
  | 'insufficient_data'
  | 'insufficient_weight_data'
  | 'time_off_excluded'
  | 'adjustment_cap_applied'
  | 'calorie_floor'
  | 'rate_ceiling_exceeded'
  | 'no_active_plan'
  | 'protein_exceeds_target_kcal';

export interface EngineFlag {
  code: EngineFlagCode;
  detail: string;
}

// ---- tissue energy density (the fat/lean blend, spec §7) ----

/**
 * Fat fraction of a weight change as a function of rate (% bodyweight/week):
 * linear from `fatFractionAtSlow` at `slowPctPerWeek` down to
 * `fatFractionAtFast` at `fastPctPerWeek` — slow loss is fattier, per
 * MacroFactor's published model description. The blend curve is ours, tunable.
 */
export function fatFractionForRate(absPctPerWeek: number, config: EngineConfig): number {
  if (absPctPerWeek <= config.slowPctPerWeek) return config.fatFractionAtSlow;
  if (absPctPerWeek >= config.fastPctPerWeek) return config.fatFractionAtFast;
  const t =
    (absPctPerWeek - config.slowPctPerWeek) / (config.fastPctPerWeek - config.slowPctPerWeek);
  return config.fatFractionAtSlow + t * (config.fatFractionAtFast - config.fatFractionAtSlow);
}

/** Blended kcal per kg of tissue change at a given rate and bodyweight. */
export function tissueEnergyDensityKcalPerKg(
  rateKgPerWeek: number,
  bodyweightKg: number,
  config: EngineConfig,
): number {
  const pctPerWeek = (Math.abs(rateKgPerWeek) / bodyweightKg) * 100;
  const fatFraction = fatFractionForRate(pctPerWeek, config);
  return fatFraction * config.fatDensityKcalPerKg + (1 - fatFraction) * config.leanDensityKcalPerKg;
}

// ---- expenditure estimate (spec §7 identity) ----

export interface DayIntake {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface ExpenditureInput {
  /** kcal logged per day, keyed by date key, inside [windowStart, windowEnd] */
  intakeKcalByDay: Record<string, number>;
  /** trend points inside the window (date + trendKg), ascending */
  trendPoints: Array<{ date: string; trendKg: number }>;
  windowStart: string;
  windowEnd: string;
  timeOff: ReadonlyArray<{ startDate: string; endDate: string; label: string }>;
  config: EngineConfig;
}

export interface ExpenditureResult {
  /** null when no complete logged day exists in the window */
  kcalPerDay: number | null;
  meanDailyIntakeKcal: number | null;
  /** days with intake ≥ minLoggedKcalPerDay, inside eligible days */
  completeDays: number;
  /** window days that are NOT time-off */
  eligibleDays: number;
  timeOffDays: number;
  /** completeDays / eligibleDays */
  completeness: number;
  deltaTrendKg: number | null;
  /** days the ΔtrendWeight actually spans (≤ window) */
  trendSpanDays: number | null;
  observedRateKgPerWeek: number | null;
  tissueEnergyDensityKcalPerKg: number | null;
  /** latest trend value in the window — the canonical bodyweight */
  bodyweightKg: number | null;
}

function isTimeOff(date: string, timeOff: ExpenditureInput['timeOff']): boolean {
  return timeOff.some((w) => date >= w.startDate && date <= w.endDate);
}

export function estimateExpenditure(input: ExpenditureInput): ExpenditureResult {
  const { config } = input;
  const windowDays = diffDays(input.windowEnd, input.windowStart) + 1;

  const completeDays: string[] = [];
  let timeOffDays = 0;
  for (let d = 0; d < windowDays; d++) {
    const date = addDays(input.windowStart, d);
    if (isTimeOff(date, input.timeOff)) {
      timeOffDays += 1;
      continue;
    }
    const kcal = input.intakeKcalByDay[date];
    if (kcal !== undefined && kcal >= config.minLoggedKcalPerDay) completeDays.push(date);
  }
  const eligibleDays = windowDays - timeOffDays;
  const completeness = eligibleDays > 0 ? completeDays.length / eligibleDays : 0;

  let meanDailyIntakeKcal: number | null = null;
  if (completeDays.length > 0) {
    let sum = 0;
    for (const date of completeDays) sum += input.intakeKcalByDay[date] ?? 0;
    meanDailyIntakeKcal = sum / completeDays.length;
  }

  // anchor: the last trend point strictly before the window starts — the day
  // the first intake day's storage starts from; end: the last point at or
  // before the window ends. With a full window the anchor sits one day back,
  // so the ΔtrendWeight spans exactly `windowDays` day-transitions (the spec
  // formula's divisor); when weight data only starts inside the window the
  // first in-window point anchors instead and the span shrinks honestly.
  let anchor: { date: string; trendKg: number } | undefined;
  let end: { date: string; trendKg: number } | undefined;
  for (const p of input.trendPoints) {
    if (p.date < input.windowStart) anchor = p;
    if (p.date <= input.windowEnd) end = p;
  }
  anchor ??= input.trendPoints.find((p) => p.date >= input.windowStart);
  const hasTrend = anchor !== undefined && end !== undefined && diffDays(end.date, anchor.date) > 0;
  const deltaTrendKg =
    hasTrend && anchor !== undefined && end !== undefined ? end.trendKg - anchor.trendKg : null;
  const trendSpanDays =
    hasTrend && anchor !== undefined && end !== undefined ? diffDays(end.date, anchor.date) : null;
  const bodyweightKg = end !== undefined && end.date <= input.windowEnd ? end.trendKg : null;
  const observedRateKgPerWeek =
    deltaTrendKg !== null && trendSpanDays !== null && trendSpanDays > 0
      ? (deltaTrendKg / trendSpanDays) * 7
      : null;
  const density =
    observedRateKgPerWeek !== null && bodyweightKg !== null
      ? tissueEnergyDensityKcalPerKg(observedRateKgPerWeek, bodyweightKg, config)
      : null;

  let kcalPerDay: number | null = null;
  if (
    meanDailyIntakeKcal !== null &&
    deltaTrendKg !== null &&
    trendSpanDays !== null &&
    trendSpanDays > 0 &&
    density !== null
  ) {
    kcalPerDay = meanDailyIntakeKcal - (deltaTrendKg * density) / trendSpanDays;
  }

  return {
    kcalPerDay,
    meanDailyIntakeKcal,
    completeDays: completeDays.length,
    eligibleDays,
    timeOffDays,
    completeness,
    deltaTrendKg,
    trendSpanDays,
    observedRateKgPerWeek,
    tissueEnergyDensityKcalPerKg: density,
    bodyweightKg,
  };
}

// ---- suggested targets (rateGoal ± tissue energy, guardrails applied) ----

export interface SuggestTargetsInput {
  expenditureKcalPerDay: number;
  bodyweightKg: number;
  /** signed kg/week; 0 = maintenance */
  rateGoalKgPerWeek: number;
  /** the active/previous plan's targets — protein hold + split + cap anchor */
  previousTargets: MacroTargets | null;
  /** protein floor from the plan, used only when no plan protein exists */
  proteinFloorG: number | null;
  config: EngineConfig;
}

export interface SuggestedTargets {
  targets: MacroTargets;
  /** pre-guardrail kcal, exposed for transparency */
  rawKcal: number;
  flags: EngineFlag[];
}

/**
 * suggestedKcal = expenditure + rateGoal × tissueEnergyDensity(goal) / 7
 * (rateGoal in kg/week; the term is the daily share of the goal's tissue
 * energy). Guardrails then clamp: ±cap vs the previous plan's kcal, the hard
 * calorie floor. Protein is held (Carbon's rule); the remaining kcal split
 * across carbs/fat follows the previous plan's stated carb/fat energy ratio,
 * else the default fraction. Adherence-neutral by construction: nothing here
 * reads plan compliance — only expenditure (actuals) and the goal.
 */
export function suggestWeeklyTargets(input: SuggestTargetsInput): SuggestedTargets {
  const { config } = input;
  const flags: EngineFlag[] = [];

  const goalDensity = tissueEnergyDensityKcalPerKg(
    input.rateGoalKgPerWeek,
    input.bodyweightKg,
    config,
  );
  const rawKcal = input.expenditureKcalPerDay + (input.rateGoalKgPerWeek * goalDensity) / 7;

  const goalPctPerWeek = (Math.abs(input.rateGoalKgPerWeek) / input.bodyweightKg) * 100;
  if (goalPctPerWeek > config.rateCeilingPctPerWeek) {
    flags.push({
      code: 'rate_ceiling_exceeded',
      detail: `goal rate ${goalPctPerWeek.toFixed(2)}% bodyweight/week exceeds the ${config.rateCeilingPctPerWeek}%/week ceiling — prefer a slower rate or split the deficit with activity`,
    });
  }

  let kcal = rawKcal;
  if (input.previousTargets !== null) {
    const lo = input.previousTargets.kcal - config.adjustmentCapKcalPerDay;
    const hi = input.previousTargets.kcal + config.adjustmentCapKcalPerDay;
    const clamped = Math.min(Math.max(kcal, lo), hi);
    if (clamped !== kcal) {
      flags.push({
        code: 'adjustment_cap_applied',
        detail: `raw suggestion ${Math.round(rawKcal)} kcal/day clamped to ${Math.round(clamped)} — the ±${config.adjustmentCapKcalPerDay} kcal/day change cap from the previous plan's ${Math.round(input.previousTargets.kcal)}`,
      });
      kcal = clamped;
    }
  }
  if (kcal < config.calorieFloorKcal) {
    flags.push({
      code: 'calorie_floor',
      detail: `suggested ${Math.round(kcal)} kcal/day hit the ${config.calorieFloorKcal} calorie floor — consider maintenance / reverse dieting instead of cutting further`,
    });
    kcal = config.calorieFloorKcal;
  }

  // hold protein: the previous plan's value, else the plan's floor, else a
  // bodyweight default (config tunable, not a medical claim)
  const proteinG =
    input.previousTargets?.proteinG ??
    input.proteinFloorG ??
    input.bodyweightKg * config.defaultProteinGPerKg;

  let carbsG = 0;
  let fatG = 0;
  const remaining = kcal - proteinG * 4;
  if (remaining >= 0) {
    const prevCarbKcal = (input.previousTargets?.carbsG ?? 0) * 4;
    const prevFatKcal = (input.previousTargets?.fatG ?? 0) * 9;
    const carbFraction =
      prevCarbKcal + prevFatKcal > 0
        ? prevCarbKcal / (prevCarbKcal + prevFatKcal)
        : config.defaultCarbEnergyFraction;
    carbsG = (carbFraction * remaining) / 4;
    fatG = ((1 - carbFraction) * remaining) / 9;
  } else {
    flags.push({
      code: 'protein_exceeds_target_kcal',
      detail: `held protein (${Math.round(proteinG)} g) exceeds the suggested kcal — carbs/fat suggested at zero; reconsider the protein floor or the goal rate`,
    });
  }

  return {
    targets: { kcal, proteinG, carbsG, fatG },
    rawKcal,
    flags,
  };
}

// ---- plan target resolution (shared by adherence, diary goals, day status) ----

/**
 * The plan's targets for a given date: base targets overlaid with any per-day
 * override, or null before the plan's weekStart. A plan stays authoritative
 * past its first week until replaced or completed — per-day overrides only
 * apply within the plan week itself.
 */
export function dailyTargetsFor(
  plan: Pick<NutritionPlanView, 'weekStart' | 'targets' | 'perDay'>,
  date: string,
): MacroTargets | null {
  if (diffDays(date, plan.weekStart) < 0) return null;
  const override = plan.perDay[date];
  if (override === undefined) return plan.targets;
  return {
    kcal: override.kcal ?? plan.targets.kcal,
    proteinG: override.proteinG ?? plan.targets.proteinG,
    carbsG: override.carbsG ?? plan.targets.carbsG,
    fatG: override.fatG ?? plan.targets.fatG,
  };
}

// ---- adherence (FR-9's planned-vs-actual table) ----

export interface AdherenceRow {
  date: string;
  timeOff: boolean;
  /** null when no plan covers the date (or no plan at all) */
  plannedKcal: number | null;
  planned: MacroTargets | null;
  /** null when nothing was logged that day */
  actual: DayIntake | null;
  /** actual − planned, when both exist */
  kcalDelta: number | null;
}

export function adherenceForRange(
  days: ReadonlyArray<string>,
  plan: Pick<NutritionPlanView, 'weekStart' | 'targets' | 'perDay'> | null,
  intakeByDay: Record<string, DayIntake>,
  timeOff: ReadonlyArray<{ startDate: string; endDate: string; label: string }>,
): AdherenceRow[] {
  return days.map((date) => {
    const planned = plan !== null ? dailyTargetsFor(plan, date) : null;
    const actual = intakeByDay[date] ?? null;
    return {
      date,
      timeOff: isTimeOff(date, timeOff),
      plannedKcal: planned?.kcal ?? null,
      planned,
      actual,
      kcalDelta:
        planned !== null && actual !== null && actual.kcal > 0 ? actual.kcal - planned.kcal : null,
    };
  });
}

// ---- the weekly summary assembly (FR-9, spec §7) ----

export interface WeeklySummaryInput {
  /** user-local today, passed in by the caller (tests pin it) */
  today: string;
  /** trailing window for expenditure (config default 14) */
  windowDays: number;
  /** adherence table length, ending today (7 for the weekly check-in) */
  adherenceDays: number;
  intakeByDay: Record<string, DayIntake>;
  weighIns: ReadonlyArray<WeighIn>;
  trendHalfLifeDays: number;
  timeOff: ReadonlyArray<TimeOffWindowView>;
  activePlan: NutritionPlanView | null;
  /** signed; overrides the active plan's rateGoal when provided (Coach's ask) */
  rateGoalKgPerWeekOverride?: number | null;
  config: EngineConfig;
}

export interface WeeklySuggestion {
  targets: MacroTargets | null;
  rawKcal: number | null;
  /** 'ok' when targets exist; the explicit reason when they do not */
  reason: 'ok' | 'insufficient_data' | 'insufficient_weight_data';
  flags: EngineFlag[];
}

export interface WeeklyEngineOutput {
  today: string;
  window: { start: string; end: string; days: number };
  adherence: AdherenceRow[];
  weight: {
    /** latest trend value over all weigh-ins — the canonical weight */
    trendKg: number | null;
    rateKgPerWeek: number | null;
    latestWeighIn: { date: string; kg: number } | null;
  };
  expenditure: ExpenditureResult;
  suggested: WeeklySuggestion;
  /** rate goal actually used for the suggestion */
  rateGoalKgPerWeek: number;
  flags: EngineFlag[];
  timeOffExcluded: Array<{ date: string; label: string }>;
}

export function computeWeeklySummary(input: WeeklySummaryInput): WeeklyEngineOutput {
  const { config } = input;
  const windowStart = addDays(input.today, -(input.windowDays - 1));

  // trend over ALL weigh-ins (P1's verified math); the expenditure window
  // slice reaches one day back so the Δtrend spans the window's own
  // day-transitions (see estimateExpenditure)
  const allPoints = computeWeightTrend(input.weighIns, input.trendHalfLifeDays);
  const trendSlice = allPoints.filter(
    (p: WeightTrendPoint) => p.date >= addDays(windowStart, -1) && p.date <= input.today,
  );
  const rateKgPerWeek = trendRateKgPerWeek(allPoints, config.windowDays);
  const lastWeighIn = [...input.weighIns].sort((a, b) => a.date.localeCompare(b.date)).at(-1);

  const intakeKcalByDay: Record<string, number> = {};
  for (const [date, intake] of Object.entries(input.intakeByDay)) {
    intakeKcalByDay[date] = intake.kcal;
  }

  const expenditure = estimateExpenditure({
    intakeKcalByDay,
    trendPoints: trendSlice,
    windowStart,
    windowEnd: input.today,
    timeOff: input.timeOff,
    config,
  });

  const flags: EngineFlag[] = [];
  if (input.timeOff.length > 0) {
    const excluded: Array<{ date: string; label: string }> = [];
    for (const w of input.timeOff) {
      for (let d = 0; d < input.windowDays; d++) {
        const date = addDays(windowStart, d);
        if (date >= w.startDate && date <= w.endDate) excluded.push({ date, label: w.label });
      }
    }
    if (excluded.length > 0) {
      flags.push({
        code: 'time_off_excluded',
        detail: `${excluded.length} window day(s) excluded from averages: ${excluded
          .map((e) => `${e.date} (${e.label})`)
          .join(', ')}`,
      });
    }
  }
  if (input.activePlan === null) {
    flags.push({
      code: 'no_active_plan',
      detail:
        'no active nutrition plan — adherence shows actuals only; push a plan to anchor targets',
    });
  }

  const adherence = adherenceForRange(
    Array.from({ length: input.adherenceDays }, (_, i) =>
      addDays(input.today, -(input.adherenceDays - 1 - i)),
    ),
    input.activePlan,
    input.intakeByDay,
    input.timeOff,
  );

  const rateGoal = input.rateGoalKgPerWeekOverride ?? input.activePlan?.rateGoalKgPerWeek ?? 0;

  const gates: EngineFlag[] = [];
  let suggestion: WeeklySuggestion = {
    targets: null,
    rawKcal: null,
    reason: 'insufficient_data',
    flags: [],
  };

  if (expenditure.completeness < config.completenessGate) {
    gates.push({
      code: 'insufficient_data',
      detail: `only ${expenditure.completeDays} of ${expenditure.eligibleDays} eligible window days are logged (gate ${Math.round(config.completenessGate * 100)}%) — no suggestion this week; log the week, don't invent a number`,
    });
  } else if (
    expenditure.trendSpanDays === null ||
    expenditure.trendSpanDays < config.minTrendSpanDays
  ) {
    gates.push({
      code: 'insufficient_weight_data',
      detail: `weight trend spans only ${expenditure.trendSpanDays ?? 0} of the last ${input.windowDays} days (needs ${config.minTrendSpanDays}) — no suggestion until the trend line has a floor to stand on`,
    });
    suggestion = { targets: null, rawKcal: null, reason: 'insufficient_weight_data', flags: [] };
  } else if (expenditure.kcalPerDay !== null && expenditure.bodyweightKg !== null) {
    const suggested = suggestWeeklyTargets({
      expenditureKcalPerDay: expenditure.kcalPerDay,
      bodyweightKg: expenditure.bodyweightKg,
      rateGoalKgPerWeek: rateGoal,
      previousTargets: input.activePlan?.targets ?? null,
      proteinFloorG: input.activePlan?.proteinFloorG ?? null,
      config,
    });
    suggestion = {
      targets: suggested.targets,
      rawKcal: suggested.rawKcal,
      reason: 'ok',
      flags: suggested.flags,
    };
  } else {
    // completeness passed but intake/weight pieces are missing — fall back to
    // the honest no-number answer
    gates.push({
      code: 'insufficient_data',
      detail: 'intake or weight data is missing for the window — no suggestion this week',
    });
  }

  if (suggestion.reason !== 'ok') {
    suggestion = { ...suggestion, flags: [...suggestion.flags, ...gates] };
  }

  const timeOffExcluded: Array<{ date: string; label: string }> = [];
  for (const w of input.timeOff) {
    for (let d = 0; d < input.windowDays; d++) {
      const date = addDays(windowStart, d);
      if (date >= w.startDate && date <= w.endDate) {
        timeOffExcluded.push({ date, label: w.label });
      }
    }
  }

  return {
    today: input.today,
    window: { start: windowStart, end: input.today, days: input.windowDays },
    adherence,
    weight: {
      trendKg: allPoints.at(-1)?.trendKg ?? null,
      rateKgPerWeek,
      latestWeighIn: lastWeighIn ? { date: lastWeighIn.date, kg: lastWeighIn.kg } : null,
    },
    expenditure,
    suggested: suggestion,
    rateGoalKgPerWeek: rateGoal,
    flags: [...flags, ...suggestion.flags],
    timeOffExcluded,
  };
}
