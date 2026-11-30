// Canonical nutrient keys shared across USDA and Open Food Facts so the
// micronutrient day panel can sum same-named nutrients from both sources.
//
// The map only pairs (usdaId, offKey) when the units agree (checked at parse
// time too — a mismatch demotes the entry to its source-namespace key rather
// than corrupting a day total). Anything outside the map keeps a
// `usda:<id>` / `off:<key>` key: still displayed, never wrongly merged.

export interface CanonicalMicro {
  key: string;
  usdaId: number;
  usdaName: string;
  offKey: string;
  unit: string;
}

export const CANONICAL_MICROS: readonly CanonicalMicro[] = [
  { key: 'calcium', usdaId: 1087, usdaName: 'Calcium, Ca', offKey: 'calcium', unit: 'mg' },
  { key: 'iron', usdaId: 1089, usdaName: 'Iron, Fe', offKey: 'iron', unit: 'mg' },
  { key: 'magnesium', usdaId: 1090, usdaName: 'Magnesium, Mg', offKey: 'magnesium', unit: 'mg' },
  { key: 'phosphorus', usdaId: 1097, usdaName: 'Phosphorus, P', offKey: 'phosphorus', unit: 'mg' },
  { key: 'potassium', usdaId: 1092, usdaName: 'Potassium, K', offKey: 'potassium', unit: 'mg' },
  { key: 'zinc', usdaId: 1095, usdaName: 'Zinc, Zn', offKey: 'zinc', unit: 'mg' },
  { key: 'copper', usdaId: 1098, usdaName: 'Copper, Cu', offKey: 'copper', unit: 'mg' },
  { key: 'manganese', usdaId: 1099, usdaName: 'Manganese, Mn', offKey: 'manganese', unit: 'mg' },
  { key: 'selenium', usdaId: 1100, usdaName: 'Selenium, Se', offKey: 'selenium', unit: 'µg' },
  // iodine deliberately not paired: USDA id unverified on fixtures — the
  // entries keep their source-namespace keys rather than risking a wrong merge
  {
    key: 'vitamin-c',
    usdaId: 1162,
    usdaName: 'Vitamin C, total ascorbic acid',
    offKey: 'vitamin-c',
    unit: 'mg',
  },
  { key: 'thiamin', usdaId: 1165, usdaName: 'Thiamin', offKey: 'thiamin', unit: 'mg' },
  { key: 'riboflavin', usdaId: 1166, usdaName: 'Riboflavin', offKey: 'riboflavin', unit: 'mg' },
  { key: 'niacin', usdaId: 1167, usdaName: 'Niacin', offKey: 'niacin', unit: 'mg' },
  { key: 'vitamin-b6', usdaId: 1175, usdaName: 'Vitamin B-6', offKey: 'vitamin-b6', unit: 'mg' },
  { key: 'folate', usdaId: 1177, usdaName: 'Folate, total', offKey: 'folate', unit: 'µg' },
  { key: 'vitamin-b12', usdaId: 1178, usdaName: 'Vitamin B-12', offKey: 'vitamin-b12', unit: 'µg' },
  {
    key: 'vitamin-d',
    usdaId: 1114,
    usdaName: 'Vitamin D (D2 + D3)',
    offKey: 'vitamin-d',
    unit: 'µg',
  },
  {
    key: 'vitamin-e',
    usdaId: 1163,
    usdaName: 'Vitamin E (alpha-tocopherol)',
    offKey: 'vitamin-e',
    unit: 'mg',
  },
  {
    key: 'vitamin-k',
    usdaId: 1185,
    usdaName: 'Vitamin K (phylloquinone)',
    offKey: 'vitamin-k',
    unit: 'µg',
  },
  {
    key: 'pantothenic-acid',
    usdaId: 1169,
    usdaName: 'Pantothenic acid',
    offKey: 'pantothenic-acid',
    unit: 'mg',
  },
  { key: 'cholesterol', usdaId: 1253, usdaName: 'Cholesterol', offKey: 'cholesterol', unit: 'mg' },
  {
    key: 'saturated-fat',
    usdaId: 1258,
    usdaName: 'Fatty acids, total saturated',
    offKey: 'saturated-fat',
    unit: 'g',
  },
  {
    key: 'monounsaturated-fat',
    usdaId: 1292,
    usdaName: 'Fatty acids, total monounsaturated',
    offKey: 'monounsaturated-fat',
    unit: 'g',
  },
  {
    key: 'polyunsaturated-fat',
    usdaId: 1293,
    usdaName: 'Fatty acids, total polyunsaturated',
    offKey: 'polyunsaturated-fat',
    unit: 'g',
  },
  { key: 'caffeine', usdaId: 1057, usdaName: 'Caffeine', offKey: 'caffeine', unit: 'mg' },
] as const;

export const USDA_MICRO_BY_ID: ReadonlyMap<number, CanonicalMicro> = new Map(
  CANONICAL_MICROS.map((m) => [m.usdaId, m]),
);

export const OFF_MICRO_BY_KEY: ReadonlyMap<string, CanonicalMicro> = new Map(
  CANONICAL_MICROS.map((m) => [m.offKey, m]),
);

// OFF nutriments worth showing beyond the canonical set (unit read from the
// `<key>_unit` field; OFF sodium/salt are grams and handled as core/mapped).
export const OFF_EXTRA_MICRO_KEYS: readonly string[] = [
  'salt',
  'added-sugars',
  'trans-fat',
  'vitamin-a',
  'beta-carotene',
  'lutein',
  'lycopene',
  'biotin',
  'chloride',
  'chromium',
  'fluoride',
  'molybdenum',
  'omega-3-fat',
  'omega-6-fat',
  'starch',
  'soluble-fiber',
  'insoluble-fiber',
  'lactose',
  'sucrose',
  'glucose',
  'fructose',
  'maltose',
  'alcohol',
] as const;

/** Normalize unit spellings so canonical pairs actually match ("G" → "g"). */
export function normalizeUnit(unit: string): string {
  return unit.trim().toLowerCase().replace('µ', 'u');
}
