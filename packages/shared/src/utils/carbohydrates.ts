export const SUGAR_ALCOHOLS_KEY = 'sugar-alcohols';

/** True means the source's carbohydrate total already contains that component. */
export interface CarbohydrateBasis {
  includesFiber?: boolean | undefined;
  includesSugarAlcohols?: boolean | undefined;
}

export interface CarbDetails {
  totalCarbsG: number | null;
  fiberG: number | null;
  sugarAlcoholG: number | null;
  beforeSugarAlcoholsG: number | null;
  netCarbsG: number | null;
}

function subtractIncluded(
  total: number | null,
  amount: number | null,
  included: boolean | undefined,
  roundingScale: number | null,
) {
  if (total === null) return null;
  if (included === false || amount === 0) return total;
  if (included !== true || amount === null) return null;
  // Floating-point noise may disappear; contradictory label values may not.
  const remainder = total - amount;
  const tolerance = 4 * Number.EPSILON * Math.max(roundingScale ?? 0, total, amount);
  return remainder < -tolerance ? null : Math.abs(remainder) <= tolerance ? 0 : remainder;
}

export function carbDetails(
  totalCarbsG: number | null,
  fiberG: number | null,
  sugarAlcoholG: number | null,
  basis?: CarbohydrateBasis,
): CarbDetails {
  const beforeSugarAlcoholsG =
    fiberG === null
      ? null
      : subtractIncluded(totalCarbsG, fiberG, basis?.includesFiber, totalCarbsG);
  return {
    totalCarbsG,
    fiberG,
    sugarAlcoholG,
    beforeSugarAlcoholsG,
    netCarbsG: subtractIncluded(
      beforeSugarAlcoholsG,
      sugarAlcoholG,
      basis?.includesSugarAlcohols,
      totalCarbsG,
    ),
  };
}

/** Unknown constituents make the corresponding aggregate unknown, not zero. */
export function addReported(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a + b;
}

/** Calculate per source before summing: mixed meals can use different bases. */
export function sumCarbDetails(items: readonly CarbDetails[]): CarbDetails {
  const first = items[0];
  if (!first) return carbDetails(0, null, null);
  const totals = { ...first };
  for (let i = 1; i < items.length; i++) {
    const item = items[i]!;
    totals.totalCarbsG = addReported(totals.totalCarbsG, item.totalCarbsG);
    totals.fiberG = addReported(totals.fiberG, item.fiberG);
    totals.sugarAlcoholG = addReported(totals.sugarAlcoholG, item.sugarAlcoholG);
    totals.beforeSugarAlcoholsG = addReported(
      totals.beforeSugarAlcoholsG,
      item.beforeSugarAlcoholsG,
    );
    totals.netCarbsG = addReported(totals.netCarbsG, item.netCarbsG);
  }
  return totals;
}
