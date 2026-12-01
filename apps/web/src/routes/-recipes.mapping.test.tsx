// @vitest-environment jsdom
//
// The mapping sheet's swap pin (the P5 carry-over): the sheet is keyed on the
// recipe id at its call site so a recipe switch remounts it — otherwise the
// new recipe's rows wear the old recipe's mapping and the prefill pass never
// re-runs (P5 round 3, `c351635`). This test drives that call site exactly as
// the browser does: open one recipe's sheet, switch to another with the sheet
// still open, and assert the sheet comes back rebuilt — the old lines and
// prefills gone, the new lines carrying their own prefills and grams guesses,
// and the per-recipe input state reset.
//
// The second case renders under StrictMode, whose simulated remount is what
// the prefill's alive-ref restore exists for (`1bb111d`): without the restore
// every prefill bails and the sheet stays bare in the dev stack.
//
// The page component is reached through the route module's `Route.options`:
// the page and the sheet are module-private, and this pin must not grow the
// app's export surface just to be reachable. tRPC is faked at the client
// module — the sheet's contract with the api is covered by the api's own
// tests; what is pinned here is the swap, not the wire.

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Route } from './recipes';

const h = vi.hoisted(() => {
  interface FoodFixture {
    id: number;
    name: string;
    provenance: 'lab';
    nutrientCount: number;
    per100g: {
      kcal: number | null;
      proteinG: number | null;
      carbsG: number | null;
      fatG: number | null;
    };
  }

  const food = (id: number, name: string): FoodFixture => ({
    id,
    name,
    provenance: 'lab',
    nutrientCount: 8,
    per100g: { kcal: 120, proteinG: 9, carbsG: 20, fatG: 3 },
  });

  // two mirrored recipes with their own ingredient lines — nothing shared, so
  // any surviving line after a swap is a leak, not a coincidence
  const lines = {
    57: [
      { ingredientText: '400 g duck legs', quantity: 400, unit: 'g' },
      { ingredientText: '2 sprigs thyme', quantity: 2, unit: null },
    ],
    61: [
      { ingredientText: '150 g rye flakes', quantity: 150, unit: 'g' },
      { ingredientText: '300 ml milk', quantity: 300, unit: 'ml' },
    ],
  } as const;

  const titles: Record<number, string> = { 57: 'Duck confit', 61: 'Rye porridge' };

  // the local FTS: one obvious hit per seed, keyed by the seed the sheet
  // derives (quantity prefix stripped)
  const hits: Record<string, FoodFixture> = {
    'duck legs': food(501, 'Duck legs, roasted'),
    'sprigs thyme': food(502, 'Thyme, fresh'),
    'rye flakes': food(601, 'Rye flakes'),
    milk: food(602, 'Milk, whole'),
  };

  const views = new Map(
    Object.entries(lines).map(([id, rows]) => [
      Number(id),
      {
        recipe: {
          id: Number(id),
          mealforgeRecipeId: Number(id) + 31,
          title: titles[Number(id)],
          servings: 2,
          cookedWeightGrams: null,
          matchState: 'needs-mapping' as const,
          syncedAt: '2026-11-29T00:00:00.000Z',
          lineCount: rows.length,
          mappedCount: 0,
        },
        rows: rows.map((row, index) => ({
          id: Number(id) * 10 + index,
          sortOrder: index,
          ingredientText: row.ingredientText,
          quantity: row.quantity,
          unit: row.unit,
          mappedFood: null,
          grams: null,
        })),
        nutrition: null,
      },
    ]),
  );

  const mirrorCards = [...views.values()].map((view) => view.recipe);

  const searchCalls: string[] = [];
  const liveFetches: string[] = [];
  const selectCalls: Array<{ source: string; sourceRef: string }> = [];
  // the live sections the mocked searchLive returns (P8 tests set this)
  const live: { sections: unknown[] } = { sections: [] };

  const utils = {
    recipes: {
      list: { invalidate: (): void => undefined },
      get: { invalidate: (): void => undefined },
    },
    foods: {
      searchLocal: {
        fetch: async ({ query }: { query: string }): Promise<{ results: FoodFixture[] }> => {
          searchCalls.push(query);
          const hit = hits[query];
          return { results: hit === undefined ? [] : [hit] };
        },
        invalidate: (): void => undefined,
      },
      searchLive: {
        fetch: async ({ query }: { query: string }): Promise<unknown> => {
          liveFetches.push(query);
          return live.sections;
        },
      },
      recents: { invalidate: (): void => undefined },
    },
  };

  return { views, mirrorCards, searchCalls, liveFetches, selectCalls, live, hits, utils };
});

vi.mock('../lib/trpc', () => {
  const settled = {
    isLoading: false,
    isFetching: false,
    isError: false,
    isFetched: true,
    error: null,
  };
  const query = (data: unknown) => ({ ...settled, data });
  const mutation = () => ({
    mutate: (): void => undefined,
    mutateAsync: async (): Promise<void> => undefined,
    isPending: false,
    variables: undefined,
  });

  return {
    trpc: {
      useUtils: () => h.utils,
      settings: {
        // P12: the display preference the readouts render with
        getUnitsDisplay: { useQuery: () => query('us') },
      },
      recipes: {
        bridge: { useQuery: () => query({ enabled: true, mealforgeUrl: null }) },
        chefList: { useQuery: () => query({ recipes: [] }) },
        list: { useQuery: () => query({ recipes: h.mirrorCards }) },
        get: { useQuery: ({ id }: { id: number }) => query(h.views.get(id)) },
        import: { useMutation: mutation },
        map: { useMutation: mutation },
        setCookedWeight: { useMutation: mutation },
      },
      foods: {
        searchLocal: { useQuery: () => query({ results: [] }) },
        searchLive: {
          useQuery: () => query(h.live.sections),
        },
        get: { useQuery: () => query({ portions: [] }) },
        portions: { useQuery: () => query({ portions: [], cached: true }) },
        select: {
          useMutation: () => ({
            isPending: false,
            variables: undefined,
            mutate: (
              args: { source: string; sourceRef: string },
              opts?: { onSuccess?: (card: unknown) => void; onError?: (err: Error) => void },
            ) => {
              h.selectCalls.push(args);
              opts?.onSuccess?.({
                id: 900,
                source: args.source,
                sourceRef: args.sourceRef,
                barcode: null,
                name: 'Canned diced tomatoes',
                brand: 'Muir Glen',
                provenance: 'label',
                nutrientCount: 19,
                per100g: { kcal: 21, proteinG: 0.79, carbsG: 4.37, fatG: 0.16 },
                portions: [],
                isFavorite: false,
                verified: false,
              });
            },
          }),
        },
      },
    },
  };
});

const RecipesPage = Route.options.component as () => React.ReactElement;

/** The mirror list's row button — present behind the sheet, as in the app. */
function mirrorButton(title: string): HTMLElement {
  const button = screen
    .getAllByRole('button')
    .find((element) => element.textContent?.includes(title) ?? false);
  if (button === undefined) throw new Error(`no mirror row for ${title}`);
  return button;
}

const potWeightInput = (): HTMLInputElement =>
  screen.getByPlaceholderText('weigh the finished pot…') as HTMLInputElement;

describe('the mapping sheet across a recipe switch', () => {
  it('rebuilds the rows, re-runs the prefills, and resets the per-recipe inputs', async () => {
    render(<RecipesPage />);

    fireEvent.click(mirrorButton('Duck confit'));

    // the first recipe's prefills landed: local hit + the 400 g mass guess
    expect(await screen.findByText('Duck legs, roasted')).toBeTruthy();
    expect(screen.getByLabelText('Grams for 400 g duck legs')).toHaveProperty('value', '400');
    expect(screen.getByRole('dialog', { name: 'Map — Duck confit' })).toBeTruthy();

    // per-recipe state, the way the owner would leave it mid-mapping
    fireEvent.change(potWeightInput(), { target: { value: '640' } });
    expect(potWeightInput().value).toBe('640');

    // switch recipes with the sheet still open
    fireEvent.click(mirrorButton('Rye porridge'));

    expect(await screen.findByText('Rye flakes')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Map — Rye porridge' })).toBeTruthy();

    // the new recipe's rows, prefilled by a prefill pass that re-ran
    expect(screen.getByLabelText('Grams for 150 g rye flakes')).toHaveProperty('value', '150');
    await waitFor(() => expect(h.searchCalls).toContain('rye flakes'));
    // (ml carries no invented density — the row keeps its grams guess empty)
    expect(screen.getByLabelText('Grams for 300 ml milk')).toHaveProperty('value', '');

    // none of the previous recipe's lines, foods, or input state survived
    expect(screen.queryByText('400 g duck legs')).toBeNull();
    expect(screen.queryByText('Duck legs, roasted')).toBeNull();
    expect(screen.queryAllByText('Duck confit')).toHaveLength(1); // the mirror row only
    expect(potWeightInput().value).toBe('');
  });

  it("keeps the prefills through StrictMode's simulated remount", async () => {
    render(
      <StrictMode>
        <RecipesPage />
      </StrictMode>,
    );

    fireEvent.click(mirrorButton('Duck confit'));

    expect(await screen.findByText('Duck legs, roasted')).toBeTruthy();
    expect(screen.getByLabelText('Grams for 400 g duck legs')).toHaveProperty('value', '400');
  });
});

// P8: the fresh-install mapping gap. With nothing in the local store the sheet
// used to come up bare (the diary could find the same food live). Now the
// prefill pass falls through to the merged live stack, holds the hit as an
// unpersisted suggestion, and tapping it caches the food (cache-on-select)
// exactly like the diary's sheet.
describe('the mapping sheet on a fresh install (P8)', () => {
  const fatsecretSections = [
    {
      source: 'fatsecret',
      available: true,
      unavailableReason: null,
      results: [
        {
          source: 'fatsecret',
          sourceRef: '34121',
          name: 'Canned Diced Tomatoes',
          brand: 'Muir Glen',
          barcode: null,
          provenance: 'label',
          nutrientCount: 19,
          per100g: { kcal: 21, proteinG: 0.79, carbsG: 4.37, fatG: 0.16 },
          portions: [],
          cached: false,
        },
      ],
    },
  ];

  it('prefills from the live stack and caches the food on tap', async () => {
    const savedHits = { ...h.hits };
    const savedLive = h.live.sections;
    for (const key of Object.keys(h.hits)) delete h.hits[key];
    h.live.sections = fatsecretSections;
    try {
      render(<RecipesPage />);
      fireEvent.click(mirrorButton('Duck confit'));

      // nothing local, so the live stack answered that line
      const [suggestion] = await screen.findAllByRole('button', {
        name: /Canned Diced Tomatoes/,
      });
      expect(suggestion).toBeDefined();
      expect(h.liveFetches).toContain('duck legs');
      expect(screen.getAllByText('FatSecret · TAP').length).toBeGreaterThan(0);

      fireEvent.click(suggestion!);

      await waitFor(() =>
        expect(h.selectCalls).toEqual([{ source: 'fatsecret', sourceRef: '34121' }]),
      );
      // the row now wears the cached food, and the mass guess survived
      expect(await screen.findByText('Canned diced tomatoes')).toBeTruthy();
      expect(screen.getByLabelText('Grams for 400 g duck legs')).toHaveProperty('value', '400');
    } finally {
      Object.assign(h.hits, savedHits);
      h.live.sections = savedLive;
    }
  });
});
