import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ENGINE_CONFIG,
  type MacroTargets,
  type NutritionPlanView,
  type TimeOffWindowView,
} from '../schemas';
import { addDays } from './dates';
import {
  adherenceForRange,
  computeWeeklySummary,
  type DayIntake,
  dailyTargetsFor,
  type EngineFlag,
  estimateExpenditure,
  fatFractionForRate,
  suggestWeeklyTargets,
  tissueEnergyDensityKcalPerKg,
} from './engine';

// The engine's deterministic contract (master spec §7, card AC3). Every
// property below is the spec's own wording turned into an executable check;
// the worked example is hand arithmetic written out in full, P1's pattern.

const CFG = DEFAULT_ENGINE_CONFIG;
const WIN_START = '2026-11-16'; // window: 14 days ending TODAY
const TODAY = '2026-11-29';
const DAY_BEFORE = '2026-11-15';

function day(i: number): string {
  return addDays(WIN_START, i);
}

function intakeMap(kcals: number[]): Record<string, number> {
  return Object.fromEntries(kals(kcals));
}
function kals(kcals: number[]): Array<[string, number]> {
  return kcals.map((kcal, i) => [day(i), kcal] as [string, number]);
}

const FLAT_TREND = [
  { date: DAY_BEFORE, trendKg: 80 },
  { date: TODAY, trendKg: 80 },
];

function flatWeighIns(): Array<{ date: string; kg: number }> {
  return Array.from({ length: 15 }, (_, i) => ({ date: addDays(DAY_BEFORE, i), kg: 80 }));
}

function intakeByDay(kcal: number, days = 14): Record<string, DayIntake> {
  const out: Record<string, DayIntake> = {};
  for (let i = 0; i < days; i++) {
    out[day(i)] = { kcal, proteinG: 100, carbsG: 250, fatG: 80 };
  }
  return out;
}

const PLAN_TARGETS: MacroTargets = { kcal: 2_400, proteinG: 150, carbsG: 200, fatG: 70 };

function makePlan(overrides: Partial<NutritionPlanView> = {}): NutritionPlanView {
  return {
    id: 1,
    name: 'Cut week 1',
    status: 'active',
    weekStart: WIN_START,
    targets: PLAN_TARGETS,
    perDay: {},
    proteinFloorG: null,
    rateGoalKgPerWeek: -0.5,
    rationale: 'test plan',
    pushedBy: 'coach',
    createdAt: 0,
    completedAt: null,
    ...overrides,
  };
}

function flagsOf(flags: EngineFlag[]): string[] {
  return flags.map((f) => f.code);
}

// ---------------------------------------------------------------------------
// Worked example — every number below is hand arithmetic (AC3's "one
// hand-checked worked example in test comments", P1's pattern).
//
// Window 2026-11-16..2026-11-29 (14 days), all days logged 2500 kcal.
// Trend: 80.6 kg on 11-15 → 80.0 kg on 11-29, i.e. Δtrend = −0.6 kg over
// exactly 14 day-transitions (the anchor sits one day before the window).
//
//   observedRate      = −0.6/14 × 7            = −0.30 kg/week
//   pctBodyweight     = 0.30/80 × 100          = 0.375 %/week
//   fatFraction       = 0.9 − 0.4 × (0.375−0.2)/(1.5−0.2)
//                       = 0.9 − 0.4 × 0.1346154 = 0.8461538  (= 11/13)
//   tissueDensity     = 11/13×7700 + 2/13×1000 = 86700/13   = 6669.230769 kcal/kg
//   expenditure       = 2500 − (−0.6 × 6669.230769)/14
//                       = 2500 + 285.824176    = 2785.824176 kcal/day
//
// Goal −0.5 kg/week at 80 kg → 0.625 %/week:
//   goalFatFraction   = 0.9 − 0.4 × (0.625−0.2)/1.3 = 0.9 − 0.1307692 = 0.7692308 (= 10/13)
//   goalDensity        = 10/13×7700 + 3/13×1000 = 80000/13  = 6153.846154 kcal/kg
//   rawKcal            = 2785.824176 + (−0.5 × 6153.846154)/7
//                       = 2785.824176 − 439.560440 = 2346.263736 kcal/day
// Previous plan kcal 2100 → cap window [1800, 2400]: 2346.26 fits, no clamp.
// Protein held at 150 g (600 kcal) → remaining = 2346.263736 − 600 = 1746.263736.
// Previous plan C 200 g (800 kcal) / F 70 g (630 kcal) → carb fraction 800/1430.
//   carbsG = (800/1430) × 1746.263736 / 4 = 976.930762/4 = 244.232691
//   fatG   = (630/1430) × 1746.263736 / 9 = 769.332975/9 =  85.481441
// ---------------------------------------------------------------------------

describe('estimateExpenditure — worked example', () => {
  it('matches the hand-checked expenditure exactly', () => {
    const result = estimateExpenditure({
      intakeKcalByDay: intakeMap(Array.from({ length: 14 }, () => 2_500)),
      trendPoints: [
        { date: DAY_BEFORE, trendKg: 80.6 },
        { date: TODAY, trendKg: 80.0 },
      ],
      windowStart: WIN_START,
      windowEnd: TODAY,
      timeOff: [],
      config: CFG,
    });

    expect(result.completeDays).toBe(14);
    expect(result.eligibleDays).toBe(14);
    expect(result.completeness).toBe(1);
    expect(result.meanDailyIntakeKcal).toBe(2_500);
    expect(result.deltaTrendKg).toBeCloseTo(-0.6, 9);
    expect(result.trendSpanDays).toBe(14);
    expect(result.observedRateKgPerWeek).toBeCloseTo(-0.3, 9);
    expect(result.tissueEnergyDensityKcalPerKg).toBeCloseTo(86_700 / 13, 6);
    expect(result.bodyweightKg).toBe(80.0);
    // expenditure = 2500 + 285.824176
    expect(result.kcalPerDay).toBeCloseTo(2_785.824176, 4);
  });
});

describe('suggestWeeklyTargets — worked example + guardrail clamps', () => {
  it('matches the hand-checked suggestion (cap does not bind)', () => {
    const prev: MacroTargets = { kcal: 2_100, proteinG: 150, carbsG: 200, fatG: 70 };
    const result = suggestWeeklyTargets({
      expenditureKcalPerDay: 2_500 + (0.6 * (86_700 / 13)) / 14,
      bodyweightKg: 80,
      rateGoalKgPerWeek: -0.5,
      previousTargets: prev,
      proteinFloorG: null,
      config: CFG,
    });

    expect(result.rawKcal).toBeCloseTo(2_346.263736, 4);
    expect(result.targets.kcal).toBeCloseTo(2_346.263736, 4);
    expect(result.targets.proteinG).toBe(150);
    expect(result.targets.carbsG).toBeCloseTo(244.232691, 4);
    expect(result.targets.fatG).toBeCloseTo(85.481441, 4);
    // within the previous plan's ±300 → no cap, floor, or ceiling flags
    expect(flagsOf(result.flags)).toEqual([]);
  });

  it('clamps to ±300/day of the previous plan and flags it', () => {
    // expenditure 3000, maintenance goal (0) → raw 3000; previous 2000 → cap [1700, 2300]
    const result = suggestWeeklyTargets({
      expenditureKcalPerDay: 3_000,
      bodyweightKg: 80,
      rateGoalKgPerWeek: 0,
      previousTargets: { kcal: 2_000, proteinG: 150, carbsG: 200, fatG: 70 },
      proteinFloorG: null,
      config: CFG,
    });
    expect(result.rawKcal).toBeCloseTo(3_000, 6);
    expect(result.targets.kcal).toBe(2_300);
    expect(flagsOf(result.flags)).toContain('adjustment_cap_applied');
    // protein held; remaining 2300−600 = 1700 split 800:630 by energy
    expect(result.targets.carbsG).toBeCloseTo(((800 / 1_430) * 1_700) / 4, 6);
    expect(result.targets.fatG).toBeCloseTo(((630 / 1_430) * 1_700) / 9, 6);
  });

  it('raises the calorie-floor flag instead of cutting below the floor', () => {
    // raw 900 sits inside the previous 1000±300 cap window → no cap flag;
    // the floor is what lifts it to 1500, visibly.
    const result = suggestWeeklyTargets({
      expenditureKcalPerDay: 900,
      bodyweightKg: 80,
      rateGoalKgPerWeek: 0,
      previousTargets: { kcal: 1_000, proteinG: 150, carbsG: 200, fatG: 70 },
      proteinFloorG: null,
      config: CFG,
    });
    expect(result.targets.kcal).toBe(1_500);
    const codes = flagsOf(result.flags);
    expect(codes).toContain('calorie_floor');
    expect(codes).not.toContain('adjustment_cap_applied');
  });

  it('stacks cap then floor when both bind, flagging each', () => {
    const result = suggestWeeklyTargets({
      expenditureKcalPerDay: 100,
      bodyweightKg: 80,
      rateGoalKgPerWeek: 0,
      previousTargets: { kcal: 1_000, proteinG: 150, carbsG: 200, fatG: 70 },
      proteinFloorG: null,
      config: CFG,
    });
    // raw 100 → cap clamps to 700 → floor lifts to 1500
    expect(result.targets.kcal).toBe(1_500);
    expect(flagsOf(result.flags)).toContain('adjustment_cap_applied');
    expect(flagsOf(result.flags)).toContain('calorie_floor');
  });

  it('flags goal rates above the 1%/week ceiling but still computes', () => {
    // 1.5 kg/week at 80 kg = 1.875 %/week > 1.0 ceiling; fast rates are
    // leaner tissue: density = 0.5×7700 + 0.5×1000 = 4350
    const result = suggestWeeklyTargets({
      expenditureKcalPerDay: 2_500,
      bodyweightKg: 80,
      rateGoalKgPerWeek: 1.5,
      previousTargets: { kcal: 2_400, proteinG: 150, carbsG: 200, fatG: 70 },
      proteinFloorG: null,
      config: CFG,
    });
    expect(result.rawKcal).toBeCloseTo(2_500 + (1.5 * 4_350) / 7, 4);
    const codes = flagsOf(result.flags);
    expect(codes).toContain('rate_ceiling_exceeded');
    // raw 3432.14 also exceeds the 2400+300 cap → both guardrails speak
    expect(codes).toContain('adjustment_cap_applied');
    expect(result.targets.kcal).toBe(2_700);
  });

  it('holds protein by default and falls back to g/kg without a plan', () => {
    const noPlan = suggestWeeklyTargets({
      expenditureKcalPerDay: 2_500,
      bodyweightKg: 80,
      rateGoalKgPerWeek: 0,
      previousTargets: null,
      proteinFloorG: null,
      config: CFG,
    });
    // no plan → 1.6 g/kg default (a tunable, not a claim)
    expect(noPlan.targets.proteinG).toBeCloseTo(80 * 1.6, 9);
    // remaining split by the default carb fraction
    const remaining = 2_500 - 80 * 1.6 * 4;
    expect(noPlan.targets.carbsG).toBeCloseTo((CFG.defaultCarbEnergyFraction * remaining) / 4, 6);
    expect(noPlan.targets.fatG).toBeCloseTo(
      ((1 - CFG.defaultCarbEnergyFraction) * remaining) / 9,
      6,
    );
  });
});

describe('tissue blend', () => {
  it('anchors: slow rates are fattest, fast rates leanest', () => {
    expect(fatFractionForRate(0, CFG)).toBe(0.9);
    expect(fatFractionForRate(0.2, CFG)).toBe(0.9);
    expect(fatFractionForRate(1.5, CFG)).toBe(0.5);
    expect(fatFractionForRate(5, CFG)).toBe(0.5);
    // 0.375 %/week interpolates linearly: 0.9 − 0.4×(0.175/1.3) = 11/13
    expect(fatFractionForRate(0.375, CFG)).toBeCloseTo(11 / 13, 9);
  });

  it('property: density stays within [lean, fat] and faster is leaner', () => {
    const rateArb = fc
      .integer({ min: 0, max: 300 })
      .map((v) => v / 100) // 0..3 kg/week
      .filter((r) => r > 0);
    fc.assert(
      fc.property(fc.integer({ min: 40, max: 200 }), rateArb, rateArb, (bw, r1, r2) => {
        const d1 = tissueEnergyDensityKcalPerKg(r1, bw, CFG);
        const d2 = tissueEnergyDensityKcalPerKg(r2, bw, CFG);
        expect(d1).toBeGreaterThanOrEqual(CFG.leanDensityKcalPerKg);
        expect(d1).toBeLessThanOrEqual(CFG.fatDensityKcalPerKg);
        if (r2 > r1) expect(d2).toBeLessThanOrEqual(d1);
      }),
    );
  });
});

describe('monotonicity (spec: logged intake ↑ with weight flat ⇒ expenditure ↑)', () => {
  it('property: raising any logged day strictly raises expenditure; flat weight ⇒ exact mean', () => {
    const intakesArb = fc.array(fc.integer({ min: 600, max: 4_000 }), {
      minLength: 14,
      maxLength: 14,
    });
    fc.assert(
      fc.property(
        intakesArb,
        fc.integer({ min: 0, max: 13 }),
        fc.integer({ min: 1, max: 500 }),
        (base, idx, bump) => {
          const e1 = estimateExpenditure({
            intakeKcalByDay: intakeMap(base),
            trendPoints: FLAT_TREND,
            windowStart: WIN_START,
            windowEnd: TODAY,
            timeOff: [],
            config: CFG,
          });
          const raised = [...base];
          raised[idx] = raised[idx]! + bump;
          const e2 = estimateExpenditure({
            intakeKcalByDay: intakeMap(raised),
            trendPoints: FLAT_TREND,
            windowStart: WIN_START,
            windowEnd: TODAY,
            timeOff: [],
            config: CFG,
          });
          // Δtrend = 0 → the identity is exact: expenditure == mean intake
          expect(e1.kcalPerDay).toBeCloseTo(base.reduce((a, b) => a + b, 0) / 14, 9);
          expect(e2.kcalPerDay).not.toBeNull();
          expect(e1.kcalPerDay).not.toBeNull();
          expect(e2.kcalPerDay!).toBeGreaterThan(e1.kcalPerDay!);
        },
      ),
    );
  });
});

describe('adherence-neutrality (spec: over-eating never penalizes next week)', () => {
  it('an over-eaten week suggests MORE next week, never less', () => {
    // three worlds, weight flat in all; only actual intake differs
    const summaryFor = (kcalPerDay: number) =>
      computeWeeklySummary({
        today: TODAY,
        windowDays: 14,
        adherenceDays: 7,
        intakeByDay: intakeByDay(kcalPerDay),
        weighIns: flatWeighIns(),
        trendHalfLifeDays: 7,
        timeOff: [],
        activePlan: null,
        rateGoalKgPerWeekOverride: -0.5,
        config: CFG,
      });

    const under = summaryFor(1_500);
    const onPlan = summaryFor(2_000);
    const over = summaryFor(3_000);

    // goal term at 80 kg for −0.5 kg/wk: 0.5×(80000/13)/7 = 439.560440/day
    expect(under.suggested.rawKcal).toBeCloseTo(1_500 - 439.56044, 4);
    expect(onPlan.suggested.rawKcal).toBeCloseTo(2_000 - 439.56044, 4);
    expect(over.suggested.rawKcal).toBeCloseTo(3_000 - 439.56044, 4);

    // the headline: over-eating raised next week's target, not lowered it —
    // there is no make-up penalty anywhere in the math
    expect(over.suggested.targets!.kcal).toBeGreaterThan(onPlan.suggested.targets!.kcal);
    expect(onPlan.suggested.targets!.kcal).toBeGreaterThan(under.suggested.targets!.kcal);
    // the under-eaten week's raw suggestion fell below the floor → guarded,
    // visibly (a floor is a guardrail, not a punishment)
    expect(under.suggested.targets!.kcal).toBe(CFG.calorieFloorKcal);
    expect(flagsOf(under.suggested.flags)).toContain('calorie_floor');
  });
});

describe('completeness gate (spec: under-logged week ⇒ no suggestion, explicit reason)', () => {
  const summaryWith = (loggedDays: number) =>
    computeWeeklySummary({
      today: TODAY,
      windowDays: 14,
      adherenceDays: 7,
      intakeByDay: intakeByDay(2_500, loggedDays),
      weighIns: flatWeighIns(),
      trendHalfLifeDays: 7,
      timeOff: [],
      activePlan: makePlan(),
      config: CFG,
    });

  it('property: fewer than the gate fraction of logged days → suppressed', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 11 }), (loggedDays) => {
        const summary = summaryWith(loggedDays);
        expect(summary.expenditure.completeDays).toBe(loggedDays);
        expect(summary.suggested.targets).toBeNull();
        expect(summary.suggested.reason).toBe('insufficient_data');
        expect(flagsOf(summary.flags)).toContain('insufficient_data');
      }),
    );
  });

  it('boundary: 12 of 14 days (0.857) passes the 0.8 gate', () => {
    const summary = summaryWith(12);
    expect(summary.suggested.reason).toBe('ok');
    expect(summary.suggested.targets).not.toBeNull();
    expect(flagsOf(summary.flags)).not.toContain('insufficient_data');
  });

  it('boundary: 11 of 14 days (0.786) is under the gate', () => {
    const summary = summaryWith(11);
    expect(summary.suggested.targets).toBeNull();
    expect(summary.suggested.reason).toBe('insufficient_data');
  });

  it('days logging under the implausibility floor count as not-logged', () => {
    const intake: Record<string, DayIntake> = {};
    for (let i = 0; i < 14; i++) {
      // every day "logged", but 6 of them at snack-level 200 kcal
      intake[day(i)] = { kcal: i < 8 ? 2_500 : 200, proteinG: 10, carbsG: 20, fatG: 5 };
    }
    const summary = computeWeeklySummary({
      today: TODAY,
      windowDays: 14,
      adherenceDays: 7,
      intakeByDay: intake,
      weighIns: flatWeighIns(),
      trendHalfLifeDays: 7,
      timeOff: [],
      activePlan: makePlan(),
      config: CFG,
    });
    expect(summary.expenditure.completeDays).toBe(8);
    expect(summary.suggested.reason).toBe('insufficient_data');
  });

  it('weight data too short → explicit insufficient_weight_data', () => {
    const summary = computeWeeklySummary({
      today: TODAY,
      windowDays: 14,
      adherenceDays: 7,
      intakeByDay: intakeByDay(2_500),
      // weigh-ins only inside the last 5 days → trend span 4 < 7
      weighIns: Array.from({ length: 5 }, (_, i) => ({ date: addDays(TODAY, -(4 - i)), kg: 80 })),
      trendHalfLifeDays: 7,
      timeOff: [],
      activePlan: makePlan(),
      config: CFG,
    });
    expect(summary.suggested.targets).toBeNull();
    expect(summary.suggested.reason).toBe('insufficient_weight_data');
    expect(flagsOf(summary.flags)).toContain('insufficient_weight_data');
  });
});

describe('time-off windows (spec: excluded from averages and flagged)', () => {
  it('a vacation day of 9000 kcal leaves the mean untouched and is flagged', () => {
    const intake = intakeByDay(2_500);
    intake['2026-11-20'] = { kcal: 9_000, proteinG: 100, carbsG: 250, fatG: 80 };
    const vacation: TimeOffWindowView[] = [
      { id: 1, startDate: '2026-11-20', endDate: '2026-11-20', label: 'Vacation', notes: null },
    ];

    const summary = computeWeeklySummary({
      today: TODAY,
      windowDays: 14,
      adherenceDays: 7,
      intakeByDay: intake,
      weighIns: flatWeighIns(),
      trendHalfLifeDays: 7,
      timeOff: vacation,
      activePlan: makePlan(),
      config: CFG,
    });

    // without the window the 9000 day would drag the mean to (13×2500+9000)/14
    // = 2964.2857; excluded, the estimate sees exactly the other 13 days
    expect(summary.expenditure.meanDailyIntakeKcal).toBe(2_500);
    expect(summary.expenditure.eligibleDays).toBe(13);
    expect(summary.expenditure.timeOffDays).toBe(1);
    expect(summary.expenditure.completeness).toBe(1);
    expect(summary.expenditure.kcalPerDay).toBe(2_500);
    expect(flagsOf(summary.flags)).toContain('time_off_excluded');
    expect(summary.timeOffExcluded).toEqual([{ date: '2026-11-20', label: 'Vacation' }]);
  });

  it('adherence rows carry the time-off marker', () => {
    const rows = adherenceForRange(
      ['2026-11-23', '2026-11-24'],
      makePlan(),
      { '2026-11-23': { kcal: 2_400, proteinG: 150, carbsG: 200, fatG: 70 } },
      [{ startDate: '2026-11-24', endDate: '2026-11-24', label: 'Illness' }],
    );
    expect(rows[0]?.timeOff).toBe(false);
    expect(rows[1]?.timeOff).toBe(true);
  });
});

describe('dailyTargetsFor (per-day overrides, FR-8)', () => {
  const plan = makePlan({
    perDay: { '2026-11-27': { kcal: 1_800, carbsG: 120 } },
  });

  it('returns null before the plan week starts', () => {
    expect(dailyTargetsFor(plan, '2026-11-15')).toBeNull();
  });

  it('merges partial overrides onto the base targets', () => {
    const t = dailyTargetsFor(plan, '2026-11-27');
    expect(t).not.toBeNull();
    expect(t!.kcal).toBe(1_800);
    expect(t!.carbsG).toBe(120);
    // untouched fields fall through to the base
    expect(t!.proteinG).toBe(150);
    expect(t!.fatG).toBe(70);
  });

  it('base targets on override-free days, including past the first week', () => {
    expect(dailyTargetsFor(plan, '2026-11-26')).toEqual(PLAN_TARGETS);
    expect(dailyTargetsFor(plan, '2026-12-10')).toEqual(PLAN_TARGETS);
  });
});

describe('computeWeeklySummary — seeded synthetic week (card AC4 shape)', () => {
  it('flat weight, full logging: every number hand-checkable', () => {
    const summary = computeWeeklySummary({
      today: TODAY,
      windowDays: 14,
      adherenceDays: 7,
      intakeByDay: intakeByDay(2_500),
      weighIns: flatWeighIns(),
      trendHalfLifeDays: 7,
      timeOff: [],
      activePlan: makePlan(), // kcal 2400, protein 150, C 200, F 70, goal −0.5
      config: CFG,
    });

    // window + adherence
    expect(summary.window).toEqual({ start: WIN_START, end: TODAY, days: 14 });
    expect(summary.adherence).toHaveLength(7);
    const firstRow = summary.adherence[0]!;
    expect(firstRow.date).toBe('2026-11-23');
    expect(firstRow.planned).toEqual(PLAN_TARGETS);
    expect(firstRow.actual?.kcal).toBe(2_500);
    expect(firstRow.kcalDelta).toBe(100);

    // weight: constant weigh-ins → trend exactly 80, rate exactly 0
    expect(summary.weight.trendKg).toBe(80);
    expect(summary.weight.rateKgPerWeek).toBe(0);
    expect(summary.weight.latestWeighIn).toEqual({ date: TODAY, kg: 80 });

    // expenditure: Δtrend = 0 → exactly the mean intake
    expect(summary.expenditure.kcalPerDay).toBe(2_500);
    expect(summary.expenditure.completeness).toBe(1);

    // suggestion: raw = 2500 − 0.5×(80000/13)/7 = 2060.439560
    expect(summary.suggested.rawKcal).toBeCloseTo(2_060.43956, 4);
    // the ±300 cap from the active plan's 2400 clamps it to 2100, visibly
    expect(summary.suggested.targets?.kcal).toBe(2_100);
    expect(summary.suggested.targets?.proteinG).toBe(150);
    // remaining 2100 − 600 = 1500, split 800:630 by the plan's stated ratio
    expect(summary.suggested.targets?.carbsG).toBeCloseTo(((800 / 1_430) * 1_500) / 4, 6);
    expect(summary.suggested.targets?.fatG).toBeCloseTo(((630 / 1_430) * 1_500) / 9, 6);
    expect(flagsOf(summary.suggested.flags)).toEqual(['adjustment_cap_applied']);
    expect(summary.rateGoalKgPerWeek).toBe(-0.5);
  });

  it('ramp weight: the summary reproduces an independent closed-form EWMA', () => {
    // raw weigh-ins decline exactly 0.3 kg/week from 11-15 (dense — no
    // interpolation). The expected trend below is the CLOSED FORM
    //   trend_n = (1−α)^n·v_0 + α·Σ_{i=1..n}(1−α)^{n−i}·v_i
    // written out independently of the implementation's recursion (P1's
    // cross-check pattern).
    const alpha = 1 - 2 ** (-1 / 7);
    const vs = Array.from({ length: 15 }, (_, i) => 80 - (0.3 / 7) * i);
    const expected: number[] = [vs[0]!];
    for (let n = 1; n < vs.length; n++) {
      let acc = (1 - alpha) ** n * vs[0]!;
      for (let i = 1; i <= n; i++) acc += alpha * (1 - alpha) ** (n - i) * vs[i]!;
      expected.push(acc);
    }

    const summary = computeWeeklySummary({
      today: TODAY,
      windowDays: 14,
      adherenceDays: 7,
      intakeByDay: intakeByDay(2_500),
      weighIns: vs.map((kg, i) => ({ date: addDays(DAY_BEFORE, i), kg })),
      trendHalfLifeDays: 7,
      timeOff: [],
      activePlan: null,
      rateGoalKgPerWeekOverride: -0.3, // match the observed rate: maintenance-ish
      config: CFG,
    });

    const delta = expected[14]! - expected[0]!;
    expect(summary.expenditure.deltaTrendKg).toBeCloseTo(delta, 9);
    expect(summary.expenditure.trendSpanDays).toBe(14);
    expect(summary.expenditure.observedRateKgPerWeek).toBeCloseTo((delta / 14) * 7, 9);
    expect(summary.expenditure.bodyweightKg).toBeCloseTo(expected[14]!, 9);
    expect(summary.weight.rateKgPerWeek).toBeCloseTo((delta / 14) * 7, 9);

    const density = tissueEnergyDensityKcalPerKg((delta / 14) * 7, expected[14]!, CFG);
    expect(summary.expenditure.kcalPerDay).toBeCloseTo(2_500 - (delta * density) / 14, 9);
  });

  it('no plan → adherence actuals only + no_active_plan flag', () => {
    const summary = computeWeeklySummary({
      today: TODAY,
      windowDays: 14,
      adherenceDays: 7,
      intakeByDay: intakeByDay(2_500),
      weighIns: flatWeighIns(),
      trendHalfLifeDays: 7,
      timeOff: [],
      activePlan: null,
      config: CFG,
    });
    expect(summary.adherence.every((r) => r.planned === null)).toBe(true);
    expect(flagsOf(summary.flags)).toContain('no_active_plan');
    // rateGoal defaults to maintenance without a plan or override
    expect(summary.rateGoalKgPerWeek).toBe(0);
  });
});
