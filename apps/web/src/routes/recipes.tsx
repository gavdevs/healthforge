import type {
  FoodCard,
  FoodProvenance,
  MealforgeRecipeSummary,
  RecipeMapRow,
  RecipeMirrorCard,
  RecipeNutrition,
} from '@healthforge/shared/schemas';
import { parseQuantityToGrams } from '@healthforge/shared/utils';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { SheetFrame } from '../components/FoodSearchSheet';
import { Placeholder } from '../components/Placeholder';
import { ProvenanceBadge } from '../components/ProvenanceBadge';
import { trpc } from '../lib/trpc';

// The mealforge bridge (FR-11, spec §8): mealforge stays the recipe base —
// this page imports a chef recipe, walks the owner through the one-time
// ingredient mapping (prefilled suggestions, his confirmations), takes the
// optional cooked-pot weight, and from then on the recipe is a
// recipe-provenance food the diary's food search logs by grams.
//
// The prefills are client-side convenience ONLY: the top local FTS hit per
// line and a mass-unit grams guess, both overridable, none persisted until
// the owner saves. No auto-matching engine exists anywhere in this flow —
// by the owner's explicit design.

export const Route = createFileRoute('/recipes')({
  component: RecipesPage,
});

function RecipesPage(): React.ReactElement {
  const bridge = trpc.recipes.bridge.useQuery();
  const [mappingId, setMappingId] = useState<number | null>(null);

  if (bridge.isLoading) {
    return <div className="px-5 pt-6 text-sm text-ink-soft">checking the bridge…</div>;
  }

  // FR-11's config gate: no MEALFORGE_URL, no bridge — the whole surface
  // collapses to this one honest note
  if (bridge.data && !bridge.data.enabled) {
    return (
      <Placeholder
        glyph="🥘"
        title="The recipe bridge is off"
        hint="Set MEALFORGE_URL to your mealforge instance and the chef recipes appear here for import — map their ingredients to foods and grams once, then log weighed portions straight from food search."
      />
    );
  }

  return (
    <div className="px-5 pt-6 pb-4">
      <h1 className="font-display text-xl font-semibold">Recipes</h1>
      <p className="mt-1 text-xs text-ink-soft">
        chef recipes from mealforge · map ingredients once · log by scale
      </p>

      <ChefRecipes onOpenMapping={setMappingId} />
      <MirrorList onOpenMapping={setMappingId} />

      {/* key: a recipe switch (import with a sheet open, a keyboard tab past
          the backdrop) must remount the sheet — the previous instance would
          otherwise wear its old rows and never re-run the prefill pass */}
      {mappingId !== null && (
        <RecipeMappingSheet
          key={mappingId}
          recipeId={mappingId}
          onClose={() => setMappingId(null)}
        />
      )}
    </div>
  );
}

// ---- the chef list (read straight through from mealforge) ----

function ChefRecipes({
  onOpenMapping,
}: {
  onOpenMapping: (id: number) => void;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const chef = trpc.recipes.chefList.useQuery({});
  const importMutation = trpc.recipes.import.useMutation({
    onSuccess: (imported) => {
      void utils.recipes.list.invalidate();
      onOpenMapping(imported.recipe.id); // straight into the mapping screen
    },
  });

  return (
    <section className="mt-5">
      <h2 className="font-display text-base font-semibold">Chef recipes</h2>
      {chef.isFetching && <p className="mt-2 text-xs text-ink-soft">asking mealforge…</p>}
      {chef.isError && (
        <p className="mt-2 rounded-xl border border-ember/40 bg-ember-soft px-3 py-2 text-xs text-ember">
          mealforge did not answer — {chef.error.message}
        </p>
      )}
      {chef.data && chef.data.recipes.length === 0 && (
        <p className="mt-2 text-xs text-ink-soft">no recipes in mealforge yet</p>
      )}
      <ul className="mt-2 flex flex-col gap-2">
        {(chef.data?.recipes ?? []).slice(0, 12).map((recipe) => (
          <ChefRecipeRow
            key={recipe.id}
            recipe={recipe}
            onImport={() => importMutation.mutate({ mealforgeRecipeId: recipe.id })}
            pending={
              importMutation.isPending && importMutation.variables?.mealforgeRecipeId === recipe.id
            }
          />
        ))}
      </ul>
    </section>
  );
}

function ChefRecipeRow({
  recipe,
  onImport,
  pending,
}: {
  recipe: MealforgeRecipeSummary;
  onImport: () => void;
  pending: boolean;
}): React.ReactElement {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-line bg-card px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {recipe.title}
          {recipe.isFavorite && <span className="ml-1 text-ember">★</span>}
        </p>
        <p className="truncate text-xs text-ink-soft">
          {recipe.servings} servings · mealforge #{recipe.id}
        </p>
      </div>
      <button
        type="button"
        onClick={onImport}
        disabled={pending}
        className="shrink-0 rounded-full bg-pulse px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
      >
        {pending ? 'importing…' : 'import'}
      </button>
    </li>
  );
}

// ---- the local mirror ----

function MirrorList({
  onOpenMapping,
}: {
  onOpenMapping: (id: number) => void;
}): React.ReactElement {
  const mirrors = trpc.recipes.list.useQuery();

  return (
    <section className="mt-6">
      <h2 className="font-display text-base font-semibold">Your recipes</h2>
      {mirrors.data && mirrors.data.recipes.length === 0 && (
        <p className="mt-2 text-xs text-ink-soft">
          nothing imported yet — pick a chef recipe above
        </p>
      )}
      <ul className="mt-2 flex flex-col gap-2">
        {(mirrors.data?.recipes ?? []).map((recipe) => (
          <li key={recipe.id}>
            <button
              type="button"
              onClick={() => onOpenMapping(recipe.id)}
              className="flex w-full items-center gap-3 rounded-xl border border-line bg-card px-3 py-2.5 text-left active:bg-pulse/5"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{recipe.title}</p>
                <p className="truncate text-xs text-ink-soft">
                  {recipe.servings} servings · {recipe.mappedCount}/{recipe.lineCount} lines mapped
                  {recipe.cookedWeightGrams !== null &&
                    ` · pot weighs ${Math.round(recipe.cookedWeightGrams)} g cooked`}
                </p>
              </div>
              <span
                className={`shrink-0 rounded border px-1.5 py-px text-[0.6rem] font-semibold tracking-wide ${
                  recipe.matchState === 'mapped'
                    ? 'bg-check/15 text-ink-soft border-line'
                    : 'bg-ember-soft text-ember border-ember/40'
                }`}
              >
                {recipe.matchState === 'mapped' ? 'MAPPED' : 'NEEDS MAPPING'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {mirrors.data?.recipes.some((r) => r.matchState === 'mapped') && (
        <p className="mt-2 text-xs text-ink-soft">
          mapped recipes log from the diary's food search like any other food — weigh the bowl, type
          the grams.
        </p>
      )}
    </section>
  );
}

// ---- the mapping screen (the heart — one row per ingredient line) ----

interface RowState {
  mapId: number;
  food: { id: number; name: string; provenance: FoodProvenance; nutrientCount: number } | null;
  grams: number | null;
  /** true while the row still carries its untouched client-side suggestion */
  suggested: boolean;
}

/** The search seed: the line's food name, quantity prefix stripped. */
function seedOf(row: RecipeMapRow): string {
  if (row.quantity !== null) {
    const prefix = `${row.quantity}${row.unit !== null ? ` ${row.unit}` : ''} `;
    if (row.ingredientText.startsWith(prefix)) return row.ingredientText.slice(prefix.length);
  }
  return row.ingredientText;
}

function RecipeMappingSheet({
  recipeId,
  onClose,
}: {
  recipeId: number;
  onClose: () => void;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const view = trpc.recipes.get.useQuery({ id: recipeId });
  const [rows, setRows] = useState<RowState[] | null>(null);
  const [cookedWeightInput, setCookedWeightInput] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedOnce, setSavedOnce] = useState(false);

  const saveMap = trpc.recipes.map.useMutation({
    onSuccess: () => {
      setSaveError(null);
      setSavedOnce(true);
      void utils.recipes.get.invalidate({ id: recipeId });
      void utils.recipes.list.invalidate();
    },
    onError: (err) => setSaveError(err.message),
  });
  const setCookedWeight = trpc.recipes.setCookedWeight.useMutation({
    onSuccess: () => {
      void utils.recipes.get.invalidate({ id: recipeId });
      void utils.recipes.list.invalidate();
    },
  });

  // build the row states once per view: existing mappings first, then the
  // client-side prefills (top local hit + mass-unit grams guess) for the
  // unmapped lines — suggestions the owner confirms, changes, or clears.
  // The alive-ref (not the effect cleanup) guards the in-flight prefill: the
  // cleanup would fire on this effect's own setRows and cancel it.
  const alive = useRef(true);
  useEffect(() => {
    // restored in the mount body: dev's React.StrictMode runs every effect's
    // cleanup once right after the first mount (the simulated remount) —
    // without this restore the ref would sit false and each in-flight
    // prefill would bail, leaving the sheet bare in the dev stack
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!view.data || rows !== null) return;
    const initial: RowState[] = view.data.rows.map((row) => ({
      mapId: row.id,
      food:
        row.mappedFood !== null
          ? {
              id: row.mappedFood.id,
              name: row.mappedFood.name,
              provenance: row.mappedFood.provenance,
              nutrientCount: row.mappedFood.nutrientCount,
            }
          : null,
      grams: row.grams,
      suggested: false,
    }));
    setRows(initial);

    // prefill pass: top local FTS hit + parsed grams, per unmapped line
    const prefill = async (data: NonNullable<typeof view.data>): Promise<void> => {
      const updates = await Promise.all(
        data.rows.map(async (row, index) => {
          if (row.mappedFood !== null) return null; // the owner already mapped it
          const seed = seedOf(row);
          const guess = parseQuantityToGrams(row.quantity, row.unit);
          let top: FoodCard | null = null;
          if (seed.trim().length > 0) {
            try {
              const local = await utils.foods.searchLocal.fetch({ query: seed });
              top = local.results[0] ?? null;
            } catch {
              top = null; // prefill is convenience — never blocks the flow
            }
          }
          return { index, top, guess };
        }),
      );
      if (!alive.current) return;
      setRows((prev) => {
        if (prev === null) return prev;
        return prev.map((state, index) => {
          const update = updates.find((u) => u !== null && u.index === index);
          if (update === undefined || update === null) return state;
          if (state.food !== null || state.grams !== null) return state;
          return {
            ...state,
            food:
              update.top !== null
                ? {
                    id: update.top.id,
                    name: update.top.name,
                    provenance: update.top.provenance,
                    nutrientCount: update.top.nutrientCount,
                  }
                : null,
            grams: update.guess,
            suggested: update.top !== null || update.guess !== null,
          };
        });
      });
    };
    void prefill(view.data);
  }, [view.data, rows, utils]);

  const recipe: RecipeMirrorCard | undefined = view.data?.recipe;
  const nutrition: RecipeNutrition | null = view.data?.nutrition ?? null;
  const mappedCount = rows?.filter((r) => r.food !== null && r.grams !== null).length ?? 0;
  const lineCount = view.data?.rows.length ?? 0;
  const allMapped = lineCount > 0 && mappedCount === lineCount;

  const updateRow = (index: number, patch: Partial<RowState>): void => {
    setRows((prev) =>
      prev === null
        ? prev
        : prev.map((r, i) => (i === index ? { ...r, ...patch, suggested: false } : r)),
    );
  };

  const save = (): void => {
    if (rows === null) return;
    setSaveError(null);
    saveMap.mutate({
      recipeId,
      rows: rows.map((r) => ({
        mapId: r.mapId,
        foodId: r.food !== null && r.grams !== null ? r.food.id : null,
        grams: r.food !== null && r.grams !== null ? r.grams : null,
      })),
    });
  };

  const saveCookedWeight = (): void => {
    const trimmed = cookedWeightInput.trim();
    setCookedWeight.mutate({
      recipeId,
      cookedWeightGrams: trimmed.length === 0 ? null : Number(trimmed),
    });
  };

  return (
    <SheetFrame title={recipe ? `Map — ${recipe.title}` : 'Map recipe'} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {recipe && (
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <p className="text-sm font-medium">{recipe.title}</p>
              <p className="text-xs text-ink-soft">
                {recipe.servings} servings · mealforge #{recipe.mealforgeRecipeId}
              </p>
            </div>
            <span
              className={`rounded border px-1.5 py-px text-[0.6rem] font-semibold tracking-wide ${
                recipe.matchState === 'mapped'
                  ? 'bg-check/15 text-ink-soft border-line'
                  : 'bg-ember-soft text-ember border-ember/40'
              }`}
            >
              {recipe.matchState === 'mapped' ? 'MAPPED' : 'NEEDS MAPPING'}
            </span>
          </div>
        )}

        {/* the one-time cooked pot weight — the per-cooked-gram basis (§8.3) */}
        <div className="rounded-xl border border-line bg-card px-3 py-2.5">
          <p className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
            cooked pot weight (optional, once)
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              type="number"
              inputMode="decimal"
              min="1"
              placeholder={
                recipe?.cookedWeightGrams !== null && recipe?.cookedWeightGrams !== undefined
                  ? String(Math.round(recipe.cookedWeightGrams))
                  : 'weigh the finished pot…'
              }
              value={cookedWeightInput}
              onChange={(e) => setCookedWeightInput(e.target.value)}
              className="w-36 rounded-xl border border-line bg-paper px-3 py-2 text-sm focus:border-pulse focus:outline-none"
            />
            <span className="text-xs text-ink-soft">g cooked</span>
            <button
              type="button"
              onClick={saveCookedWeight}
              disabled={setCookedWeight.isPending}
              className="rounded-full border border-line px-3 py-1.5 text-xs text-ink-soft disabled:opacity-40"
            >
              {setCookedWeight.isPending ? 'saving…' : 'save weight'}
            </button>
            {recipe?.cookedWeightGrams != null && (
              <button
                type="button"
                onClick={() => setCookedWeight.mutate({ recipeId, cookedWeightGrams: null })}
                className="text-[0.7rem] text-ink-soft underline decoration-dotted"
              >
                clear
              </button>
            )}
          </div>
          <p className="mt-1.5 text-[0.7rem] text-ink-soft">
            {recipe?.cookedWeightGrams != null
              ? 'logging is per cooked gram — the scale is exact'
              : 'without it, logging falls back to per-portion on the raw ingredient basis'}
          </p>
        </div>

        {/* one row per ingredient line */}
        <div className="flex flex-col gap-3">
          {rows === null && <p className="text-xs text-ink-soft">loading the lines…</p>}
          {rows !== null &&
            view.data?.rows.map((row, index) => (
              <MapRow
                key={row.id}
                row={row}
                state={rows[index]}
                onSelect={(food) => updateRow(index, { food })}
                onGrams={(grams) => updateRow(index, { grams })}
                onClear={() => updateRow(index, { food: null, grams: null })}
              />
            ))}
        </div>

        {saveError && <p className="text-xs text-rose">{saveError}</p>}

        {/* computed from the mapped foods at save — the three logging views */}
        {nutrition !== null && <NutritionPanel nutrition={nutrition} partial={!allMapped} />}

        <button
          type="button"
          onClick={save}
          disabled={saveMap.isPending || rows === null}
          className="rounded-full bg-pulse px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {saveMap.isPending
            ? 'saving…'
            : allMapped
              ? 'save mapping'
              : `save (${mappedCount}/${lineCount} mapped)`}
        </button>
        {savedOnce && (
          <p className="text-center text-xs text-ink-soft">
            saved — mapped recipes log from the diary's food search, or Coach logs them from chat
          </p>
        )}
      </div>
    </SheetFrame>
  );
}

function MapRow({
  row,
  state,
  onSelect,
  onGrams,
  onClear,
}: {
  row: RecipeMapRow;
  state: RowState | undefined;
  onSelect: (food: RowState['food']) => void;
  onGrams: (grams: number | null) => void;
  onClear: () => void;
}): React.ReactElement {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState(seedOf(row));
  const searchRef = useRef<HTMLInputElement>(null);
  // focus the freshly opened per-row search without the autofocus attribute
  // (the a11y rule prefers an explicit, programmatic focus)
  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);
  const trimmed = query.trim();
  const local = trpc.foods.searchLocal.useQuery(
    { query: trimmed },
    { enabled: searchOpen && trimmed.length > 0 },
  );

  if (state === undefined) return <li className="text-xs text-ink-soft">…</li>;

  return (
    <div className="rounded-xl border border-line bg-card px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium">{row.ingredientText}</p>
        {state.suggested && (
          <span className="shrink-0 rounded border border-line bg-paper px-1.5 py-px text-[0.6rem] font-semibold tracking-wide text-ink-soft">
            SUGGESTED
          </span>
        )}
      </div>

      <div className="mt-2 flex items-center gap-2">
        {state.food !== null ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="min-w-0 flex-1 truncate text-left text-xs text-ink-soft underline decoration-dotted"
            >
              {state.food.name}
            </button>
            <ProvenanceBadge
              provenance={state.food.provenance}
              nutrientCount={state.food.nutrientCount}
            />
            <button
              type="button"
              onClick={onClear}
              aria-label={`Clear mapping for ${row.ingredientText}`}
              className="shrink-0 text-xs text-ink-soft"
            >
              ✕
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex-1 rounded-xl border border-dashed border-line px-3 py-2 text-left text-xs text-ink-soft"
          >
            pick a food…
          </button>
        )}
        <input
          type="number"
          inputMode="decimal"
          min="1"
          placeholder="g"
          value={state.grams !== null ? String(state.grams) : ''}
          onChange={(e) => {
            const raw = e.target.value.trim();
            onGrams(raw.length === 0 ? null : Number(raw));
          }}
          className="w-24 rounded-xl border border-line bg-paper px-2.5 py-2 text-right text-sm focus:border-pulse focus:outline-none"
          aria-label={`Grams for ${row.ingredientText}`}
        />
      </div>

      {searchOpen && (
        <div className="mt-2 flex flex-col gap-1.5">
          <input
            type="search"
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="search your foods…"
            className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-sm focus:border-pulse focus:outline-none"
          />
          {local.data?.results.slice(0, 8).map((food) => (
            <button
              key={food.id}
              type="button"
              onClick={() => {
                onSelect({
                  id: food.id,
                  name: food.name,
                  provenance: food.provenance,
                  nutrientCount: food.nutrientCount,
                });
                setSearchOpen(false);
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left active:bg-pulse/5"
            >
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{food.name}</span>
              <ProvenanceBadge provenance={food.provenance} nutrientCount={food.nutrientCount} />
              <span className="font-quant text-[0.65rem] text-ink-soft">
                {Math.round(food.per100g.kcal ?? 0)}
                <span className="text-[0.55rem]"> kcal/100g</span>
              </span>
            </button>
          ))}
          {local.isFetched && (local.data?.results.length ?? 0) === 0 && (
            <p className="px-1 text-xs text-ink-soft">
              nothing local — cache the food from the diary's search first, or map this line to a
              custom food there
            </p>
          )}
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="self-start text-[0.7rem] text-ink-soft underline decoration-dotted"
          >
            close search
          </button>
        </div>
      )}
    </div>
  );
}

function NutritionPanel({
  nutrition,
  partial,
}: {
  nutrition: RecipeNutrition;
  partial: boolean;
}): React.ReactElement {
  const fmt = (v: number | null | undefined): string =>
    v === null || v === undefined ? '—' : `${Math.round(v)}`;
  return (
    <div className="rounded-xl border border-line bg-card px-3 py-2.5">
      <p className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
        computed from the mapped foods
        {partial ? ' (partial — map every line for the real numbers)' : ''}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-quant text-xs sm:grid-cols-4">
        <Stat label="whole recipe" value={`${fmt(nutrition.totals.kcal)} kcal`} />
        <Stat label="per 100 g raw" value={`${fmt(nutrition.per100gRaw?.kcal)} kcal`} />
        <Stat
          label="per 100 g cooked"
          value={
            nutrition.perCookedGram !== null ? `${fmt(nutrition.perCookedGram.kcal)} kcal` : '—'
          }
        />
        <Stat label="per portion" value={`${fmt(nutrition.perPortion?.kcal)} kcal`} />
      </div>
      <p className="mt-1.5 text-[0.7rem] text-ink-soft">
        P {fmt(nutrition.perPortion?.proteinG)} g · C {fmt(nutrition.perPortion?.carbsG)} g · F{' '}
        {fmt(nutrition.perPortion?.fatG)} g per portion
        {nutrition.cookedWeightGrams !== null &&
          ` · basis: ${Math.round(nutrition.cookedWeightGrams)} g cooked pot`}
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <div className="min-w-0">
      <p className="text-[0.6rem] font-medium tracking-wide text-ink-soft uppercase">{label}</p>
      <p className="truncate">{value}</p>
    </div>
  );
}
