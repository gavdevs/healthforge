// The mealforge bridge's one implementation (FR-11, spec §8) — behind both
// the tRPC router and the two MCP tools, like every other feature.
//
// The stance the owner chose: NO auto-matching. Import mirrors the lines;
// the mapping screen (web) prefills suggestions client-side; this service
// persists only what the owner saved and computes nutrition from it.
// Re-syncs reconcile by line text — unchanged text keeps the owner's
// mapping, changed text re-maps, history is never touched (snapshot rule).

import type {
  LogMealforgeRecipeInput,
  MealforgeIngredient,
  RecipeMapRow,
  RecipeMapView,
  RecipeMirrorCard,
  RecipeNutrition,
  SaveRecipeMapInput,
  SetCookedWeightInput,
} from '@healthforge/shared/schemas';
import type { MacroTotals, MicroVector, Per100gValues } from '@healthforge/shared/utils';
import {
  scaleMicros,
  scalePer100g,
  sumMicroVectors,
  sumTotals,
  todayKey,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { recipeIngredientMap, recipes } from '../../db/schema';
import { type DiaryEntryView, logFood } from '../diary/service';
import { FOOD_COLUMNS, type FoodRow, parseFoodRow } from '../foods/fts';
import { getFoodRow, upsertFood } from '../foods/service';
import type { MealforgeClient } from '../mealforge/client';

const PROFILE_ID = 1; // single-user v1 (spec §3.1)
const PORTION_NAME = '1 portion';

// ---- line rendering + reconciliation ----

/** Render a mealforge ingredient line the way the mapping screen shows it. */
export function renderIngredientLine(ing: MealforgeIngredient): {
  ingredientText: string;
  quantity: number | null;
  unit: string | null;
} {
  if (ing.quantity === null) {
    return { ingredientText: ing.name, quantity: null, unit: ing.unit }; // "to taste"
  }
  const unitText = ing.unit ? ` ${ing.unit}` : '';
  return {
    ingredientText: `${ing.quantity}${unitText} ${ing.name}`, // "1.5 lb ground beef"
    quantity: ing.quantity,
    unit: ing.unit,
  };
}

/** Re-sync reconciliation key: whitespace-collapsed, case-folded line text. */
function normalizeLine(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

// ---- mirror reads ----

interface MirrorRow {
  id: number;
  mealforge_recipe_id: number;
  title: string;
  servings: number;
  cooked_weight_grams: number | null;
  match_state: 'needs-mapping' | 'mapped';
  synced_at: number;
  food_id: number | null;
}

function getMirrorRow(db: Db, id: number): MirrorRow {
  const raw = db.$client.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as
    | MirrorRow
    | undefined;
  if (raw === undefined) {
    throw new TRPCError({ code: 'NOT_FOUND', message: `no imported recipe ${id}` });
  }
  return raw;
}

function getMirrorByMealforgeId(db: Db, mealforgeRecipeId: number): MirrorRow | null {
  const raw = db.$client
    .prepare('SELECT * FROM recipes WHERE profile_id = ? AND mealforge_recipe_id = ?')
    .get(PROFILE_ID, mealforgeRecipeId) as MirrorRow | undefined;
  return raw ?? null;
}

function toMirrorCard(row: MirrorRow, lineCount: number, mappedCount: number): RecipeMirrorCard {
  return {
    id: row.id,
    mealforgeRecipeId: row.mealforge_recipe_id,
    title: row.title,
    servings: row.servings,
    cookedWeightGrams: row.cooked_weight_grams,
    matchState: row.match_state,
    syncedAt: new Date(row.synced_at).toISOString(),
    lineCount,
    mappedCount,
  };
}

interface MapRowRaw {
  map_id: number;
  sort_order: number;
  ingredient_text: string;
  quantity: number | null;
  unit: string | null;
  food_id: number | null;
  line_grams: number | null;
  // the joined foods columns (all null when unmapped) — rest of FOOD_COLUMNS
  id: number;
  name: string;
  provenance: string;
  nutrient_count: number;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  sugar_g: number | null;
  sodium_mg: number | null;
  micros: unknown;
  portions: unknown;
}

const MAP_JOIN_SQL = `SELECT ${FOOD_COLUMNS}, m.id AS map_id, m.sort_order, m.ingredient_text, m.quantity, m.unit, m.food_id, m.grams AS line_grams
  FROM recipe_ingredient_map m LEFT JOIN foods f ON f.id = m.food_id
  WHERE m.recipe_id = ? ORDER BY m.sort_order ASC, m.id ASC`;

function mapRows(db: Db, recipeId: number): Array<{ row: MapRowRaw; food: FoodRow | null }> {
  const raw = db.$client.prepare(MAP_JOIN_SQL).all(recipeId) as unknown[];
  return raw.map((r) => {
    const m = r as MapRowRaw;
    const food = m.food_id === null ? null : parseFoodRow(r);
    return { row: m, food };
  });
}

function toMapView(
  mirror: MirrorRow,
  entries: Array<{ row: MapRowRaw; food: FoodRow | null }>,
): RecipeMapView {
  const rows: RecipeMapRow[] = entries.map(({ row, food }) => ({
    id: row.map_id,
    sortOrder: row.sort_order,
    ingredientText: row.ingredient_text,
    quantity: row.quantity,
    unit: row.unit,
    mappedFood:
      food !== null
        ? {
            id: food.id,
            name: food.name,
            provenance: food.provenance,
            nutrientCount: food.nutrient_count,
            per100g: {
              kcal: food.kcal,
              proteinG: food.protein_g,
              carbsG: food.carbs_g,
              fatG: food.fat_g,
            },
          }
        : null,
    grams: row.line_grams,
  }));

  const mappedLines = entries.filter((e) => e.food !== null && e.row.line_grams !== null);
  const nutrition = computeRecipeNutrition(
    mirror.servings,
    mirror.cooked_weight_grams,
    mappedLines.map((e) => ({
      per100g: foodPer100g(e.food as FoodRow),
      micros: (e.food as FoodRow).micros,
      grams: e.row.line_grams as number,
    })),
  );

  return {
    recipe: toMirrorCard(mirror, entries.length, mappedLines.length),
    rows,
    nutrition,
  };
}

function foodPer100g(food: FoodRow): Per100gValues {
  return {
    kcal: food.kcal,
    proteinG: food.protein_g,
    carbsG: food.carbs_g,
    fatG: food.fat_g,
    fiberG: food.fiber_g,
    sugarG: food.sugar_g,
    sodiumMg: food.sodium_mg,
  };
}

// ---- nutrition computation (pure — unit-tested) ----

function scaleTotals(totals: MacroTotals, factor: number): MacroTotals {
  return {
    kcal: totals.kcal * factor,
    proteinG: totals.proteinG * factor,
    carbsG: totals.carbsG * factor,
    fatG: totals.fatG * factor,
    fiberG: totals.fiberG * factor,
    sugarG: totals.sugarG * factor,
    sodiumMg: totals.sodiumMg * factor,
  };
}

export function computeRecipeNutrition(
  servings: number,
  cookedWeightGrams: number | null,
  lines: Array<{ per100g: Per100gValues; micros: MicroVector; grams: number }>,
): RecipeNutrition | null {
  if (lines.length === 0 || servings <= 0) return null;
  const totals = sumTotals(lines.map((l) => scalePer100g(l.per100g, l.grams)));
  const rawGrams = lines.reduce((acc, l) => acc + l.grams, 0);
  if (rawGrams <= 0) return null;
  const per100gRaw = scaleTotals(totals, 100 / rawGrams);
  const perCookedGram =
    cookedWeightGrams !== null && cookedWeightGrams > 0
      ? scaleTotals(totals, 100 / cookedWeightGrams)
      : null;
  const basisGrams =
    cookedWeightGrams !== null && cookedWeightGrams > 0 ? cookedWeightGrams : rawGrams;
  const perPortion = scaleTotals(totals, 1 / servings);
  return {
    totals,
    rawGrams,
    cookedWeightGrams,
    basisGrams,
    per100gRaw,
    perCookedGram,
    perPortion,
  };
}

// ---- import / re-sync ----

export interface ImportResult extends RecipeMapView {
  /** true when a mirror already existed and this was a re-sync */
  resynced: boolean;
}

export async function importRecipe(
  db: Db,
  client: MealforgeClient,
  input: { mealforgeRecipeId: number },
): Promise<ImportResult> {
  const detail = await client.getRecipe(input.mealforgeRecipeId);
  if (detail === null) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: `mealforge has no recipe ${input.mealforgeRecipeId}`,
    });
  }

  const existing = getMirrorByMealforgeId(db, detail.id);
  const resynced = existing !== null;

  db.transaction((tx) => {
    let recipeId: number;
    if (existing === null) {
      const inserted = tx
        .insert(recipes)
        .values({
          profileId: PROFILE_ID,
          mealforgeRecipeId: detail.id,
          title: detail.title,
          servings: detail.servings,
          matchState: 'needs-mapping',
          syncedAt: new Date(),
        })
        .returning({ id: recipes.id })
        .get();
      recipeId = inserted.id;
    } else {
      recipeId = existing.id;
      // title/servings follow Chef; cooked weight and the food link are the
      // owner's and survive (spec §8.3/§8.5)
      tx.update(recipes)
        .set({
          title: detail.title,
          servings: detail.servings,
          syncedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(recipes.id, recipeId))
        .run();
    }

    // line-by-line reconciliation: match by normalized text, first-unconsumed
    const current = tx
      .select()
      .from(recipeIngredientMap)
      .where(eq(recipeIngredientMap.recipeId, recipeId))
      .all();
    const byText = new Map<string, typeof current>();
    for (const row of current) {
      const key = normalizeLine(row.ingredientText);
      const bucket = byText.get(key) ?? [];
      bucket.push(row);
      byText.set(key, bucket);
    }
    const consumed = new Set<number>();

    detail.ingredients.forEach((ing, index) => {
      const { ingredientText, quantity, unit } = renderIngredientLine(ing);
      const bucket = byText.get(normalizeLine(ingredientText));
      const match = bucket?.find((r) => !consumed.has(r.id));
      if (match !== undefined) {
        consumed.add(match.id);
        // unchanged text keeps the owner's food + grams (spec §8.5)
        tx.update(recipeIngredientMap)
          .set({ sortOrder: index, quantity, unit, updatedAt: new Date() })
          .where(eq(recipeIngredientMap.id, match.id))
          .run();
      } else {
        tx.insert(recipeIngredientMap)
          .values({
            recipeId,
            ingredientText,
            quantity,
            unit,
            sortOrder: index,
            foodId: null,
            grams: null,
          })
          .run();
      }
    });

    // vanished lines: their rows go — history is snapshot-protected anyway
    for (const row of current) {
      if (!consumed.has(row.id)) {
        tx.delete(recipeIngredientMap).where(eq(recipeIngredientMap.id, row.id)).run();
      }
    }

    updateMatchState(tx, recipeId);
  });

  // a servings/title change on a fully-mapped recipe must flow into its food
  // row (portions are basis/servings) — refresh it when the mapping is intact
  const mirrorAfter = getMirrorByMealforgeId(db, detail.id);
  if (mirrorAfter === null) throw new Error('mirror vanished after import');
  await refreshRecipeFood(db, mirrorAfter.id);

  return { ...toMapView(mirrorAfter, mapRows(db, mirrorAfter.id)), resynced };
}

// ---- match state + the computed food row ----

/** The drizzle transaction handle (import + map-save reconcile inside one). */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** mapped only when every line carries a food + grams — never on an empty recipe. */
function updateMatchState(tx: Tx, recipeId: number): void {
  const rowsAfter = tx
    .select({ foodId: recipeIngredientMap.foodId, grams: recipeIngredientMap.grams })
    .from(recipeIngredientMap)
    .where(eq(recipeIngredientMap.recipeId, recipeId))
    .all();
  const fullyMapped =
    rowsAfter.length > 0 && rowsAfter.every((r) => r.foodId !== null && r.grams !== null);
  tx.update(recipes)
    .set({ matchState: fullyMapped ? 'mapped' : 'needs-mapping', updatedAt: new Date() })
    .where(eq(recipes.id, recipeId))
    .run();
}

/**
 * Upsert the recipe's `recipe`-provenance food from the current mapping —
 * the one row logging consumes. No-op unless every line is mapped: a partial
 * mapping never writes nutrition it cannot honestly compute.
 */
async function refreshRecipeFood(db: Db, recipeId: number): Promise<number | null> {
  const mirror = getMirrorRow(db, recipeId);
  const entries = mapRows(db, recipeId);
  const mappedLines = entries.filter((e) => e.food !== null && e.row.line_grams !== null);
  const nutrition = computeRecipeNutrition(
    mirror.servings,
    mirror.cooked_weight_grams,
    mappedLines.map((e) => ({
      per100g: foodPer100g(e.food as FoodRow),
      micros: (e.food as FoodRow).micros,
      grams: e.row.line_grams as number,
    })),
  );

  const fullyMapped = entries.length > 0 && mappedLines.length === entries.length;
  if (!fullyMapped || nutrition === null || nutrition.basisGrams === null) {
    if (mirror.food_id !== null || mirror.match_state !== 'needs-mapping') {
      db.$client
        .prepare('UPDATE recipes SET match_state = ?, updated_at = ? WHERE id = ?')
        .run('needs-mapping', Date.now(), recipeId);
    }
    return null;
  }

  // the food's per-100g is per BASIS gram — cooked weight when the owner
  // weighed the pot, else the raw ingredient sum: the number the scale reads
  const basisGrams = nutrition.basisGrams;
  const per100gBasis = scaleTotals(nutrition.totals, 100 / basisGrams);
  // whole-pot micros → per-100g of the same basis
  const potMicros = sumMicroVectors(
    mappedLines.map((e) => scaleMicros((e.food as FoodRow).micros, e.row.line_grams as number)),
  );
  const microsBasis = multiplyMicros(potMicros, 100 / basisGrams);

  const foodRow = await upsertFood(db, {
    source: 'recipe',
    sourceRef: `mealforge:${mirror.mealforge_recipe_id}`,
    barcode: null,
    name: mirror.title,
    brand: null,
    provenance: 'recipe',
    // the seven core values are always computed; micros ride from the foods
    nutrientCount: 7 + Object.keys(microsBasis).length,
    per100g: per100gBasis,
    micros: microsBasis,
    portions: [{ name: PORTION_NAME, grams: basisGrams / mirror.servings }],
    searchText: '',
  });

  db.$client
    .prepare('UPDATE recipes SET food_id = ?, match_state = ?, updated_at = ? WHERE id = ?')
    .run(foodRow.id, 'mapped', Date.now(), recipeId);
  return foodRow.id;
}

function multiplyMicros(vec: MicroVector, factor: number): MicroVector {
  const out: MicroVector = {};
  for (const [key, m] of Object.entries(vec)) {
    out[key] = { name: m.name, unit: m.unit, value: m.value * factor };
  }
  return out;
}

// ---- the mapping save ----

export async function saveRecipeMap(db: Db, input: SaveRecipeMapInput): Promise<RecipeMapView> {
  getMirrorRow(db, input.recipeId); // NOT_FOUND when the recipe isn't imported

  // validate before writing: every row belongs to this recipe, every food exists
  for (const row of input.rows) {
    const mapRow = db.$client
      .prepare('SELECT recipe_id FROM recipe_ingredient_map WHERE id = ?')
      .get(row.mapId) as { recipe_id: number } | undefined;
    if (mapRow === undefined || mapRow.recipe_id !== input.recipeId) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `map row ${row.mapId} does not belong to recipe ${input.recipeId}`,
      });
    }
    if (row.foodId !== null) getFoodRow(db, row.foodId); // throws NOT_FOUND
  }

  db.transaction((tx) => {
    for (const row of input.rows) {
      tx.update(recipeIngredientMap)
        .set({ foodId: row.foodId, grams: row.grams, updatedAt: new Date() })
        .where(
          and(
            eq(recipeIngredientMap.id, row.mapId),
            eq(recipeIngredientMap.recipeId, input.recipeId),
          ),
        )
        .run();
    }
    updateMatchState(tx, input.recipeId);
  });

  await refreshRecipeFood(db, input.recipeId);
  return toMapView(getMirrorRow(db, input.recipeId), mapRows(db, input.recipeId));
}

// ---- cooked weight ----

export async function setCookedWeight(db: Db, input: SetCookedWeightInput): Promise<RecipeMapView> {
  getMirrorRow(db, input.recipeId);
  db.$client
    .prepare('UPDATE recipes SET cooked_weight_grams = ?, updated_at = ? WHERE id = ?')
    .run(input.cookedWeightGrams, Date.now(), input.recipeId);
  // the basis flip changes the food row's per-100g and portions — recompute
  await refreshRecipeFood(db, input.recipeId);
  return toMapView(getMirrorRow(db, input.recipeId), mapRows(db, input.recipeId));
}

// ---- list + views ----

export function listMirrors(db: Db): RecipeMirrorCard[] {
  const raw = db.$client
    .prepare(
      `SELECT r.*, 
        (SELECT COUNT(*) FROM recipe_ingredient_map m WHERE m.recipe_id = r.id) AS line_count,
        (SELECT COUNT(*) FROM recipe_ingredient_map m WHERE m.recipe_id = r.id AND m.food_id IS NOT NULL AND m.grams IS NOT NULL) AS mapped_count
       FROM recipes r ORDER BY r.created_at DESC, r.id DESC`,
    )
    .all() as Array<MirrorRow & { line_count: number; mapped_count: number }>;
  return raw.map((r) => toMirrorCard(r, r.line_count, r.mapped_count));
}

export function getRecipeView(db: Db, id: number): RecipeMapView {
  const mirror = getMirrorRow(db, id);
  return toMapView(mirror, mapRows(db, id));
}

// ---- chat logging ----

export interface LogRecipeResult {
  entry: DiaryEntryView;
  recipe: { id: number; mealforgeRecipeId: number; title: string; servings: number };
  /** which gram the scale reads for this recipe today */
  basis: 'cooked' | 'raw';
  /** the grams one portion weighed in at, when portions were requested */
  portionGrams: number | null;
  note: string;
}

export async function logRecipe(db: Db, input: LogMealforgeRecipeInput): Promise<LogRecipeResult> {
  const mirror = getMirrorByMealforgeId(db, input.recipeId);
  if (mirror === null) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: `no imported mealforge recipe ${input.recipeId} — import it first (import_mealforge_recipe)`,
    });
  }
  if (mirror.match_state !== 'mapped' || mirror.food_id === null) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: `recipe "${mirror.title}" is still needs-mapping — the owner maps its ingredients in the web app's Recipes section first`,
    });
  }

  const food = getFoodRow(db, mirror.food_id);
  let grams: number;
  let portionGrams: number | null = null;
  if (input.grams !== undefined) {
    grams = input.grams;
  } else {
    const portion = food.portions.find((p) => p.name === PORTION_NAME);
    if (portion === undefined) {
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'the mapped recipe food carries no portion — re-map the recipe',
      });
    }
    portionGrams = portion.grams;
    grams = (input.portions as number) * portion.grams;
  }

  // the same snapshot path log_food takes — values captured at log time,
  // so a later re-map or re-sync never rewrites this entry (snapshot rule)
  const entry = await logFood(db, {
    date: input.date ?? todayKey(),
    mealType: input.mealType,
    foodId: food.id,
    quantity: { kind: 'grams', grams },
  });

  const basis = mirror.cooked_weight_grams !== null ? 'cooked' : 'raw';
  const note =
    input.portions !== undefined
      ? `${input.portions} × ${PORTION_NAME} (${Math.round(portionGrams as number)} g) of a ${mirror.servings}-serving recipe, weighed on the ${basis} basis`
      : `${Math.round(grams * 10) / 10} g of a ${mirror.servings}-serving recipe, weighed on the ${basis} basis`;

  return {
    entry,
    recipe: {
      id: mirror.id,
      mealforgeRecipeId: mirror.mealforge_recipe_id,
      title: mirror.title,
      servings: mirror.servings,
    },
    basis,
    portionGrams,
    note,
  };
}
