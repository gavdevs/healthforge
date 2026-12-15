// @vitest-environment jsdom

// The diary's target line must never go blank and never draw a zero it does
// not know: on 2026-12-14 every row in `nutrition_plans` read `completed`, the
// day view came back with `goals = null, goalSource = 'none'`, and the page
// rendered a chart with nothing in it. Both halves are asserted here on the
// real route: an active plan draws values, and the same day without one states
// the gap in words with no empty tracks — and names the plan that used to
// apply, with the reason it stopped.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { httpLink } from '@trpc/client';
import { afterEach, describe, expect, it } from 'vitest';

import { trpc } from '../lib/trpc';
import { routeTree } from '../routeTree.gen';

const date = '2026-12-14';
const planName = 'Week 1 — keto re-entry';

const lunchEntry = {
  id: 7,
  date,
  mealType: 'lunch',
  foodId: 1,
  quantityKind: 'grams',
  grams: 200,
  portionName: null,
  name: 'Guard bowl',
  brand: null,
  provenance: 'label',
  nutrientCount: 4,
  kcal: 507.9,
  proteinG: 40,
  carbsG: 12,
  fatG: 33,
  fiberG: 3,
  sugarG: 2,
  sodiumMg: 400,
  reportedTotals: { kcal: 507.9, proteinG: 40, carbsG: 12, fatG: 33 },
  carbDetails: {
    totalCarbsG: 12,
    fiberG: 3,
    sugarAlcoholG: null,
    beforeSugarAlcoholsG: 9,
    netCarbsG: null,
  },
};

const carbDetails = {
  totalCarbsG: 12,
  fiberG: 3,
  sugarAlcoholG: null,
  beforeSugarAlcoholsG: 9,
  netCarbsG: null,
};
const emptyTotals = { kcal: null, proteinG: null, carbsG: null, fatG: null };
const emptyCarbDetails = {
  totalCarbsG: null,
  fiberG: null,
  sugarAlcoholG: null,
  beforeSugarAlcoholsG: null,
  netCarbsG: null,
};

function dayView(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    date,
    meals: { breakfast: [], lunch: [lunchEntry], dinner: [], snack: [] },
    totals: { kcal: 507.9, proteinG: 40, carbsG: 12, fatG: 33 },
    mealTotals: {
      breakfast: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
      lunch: { kcal: 507.9, proteinG: 40, carbsG: 12, fatG: 33 },
      dinner: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
      snack: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    },
    microTotals: {},
    entryCount: 1,
    reportedTotals: { kcal: 507.9, proteinG: 40, carbsG: 12, fatG: 33 },
    mealReportedTotals: {
      breakfast: emptyTotals,
      lunch: { kcal: 507.9, proteinG: 40, carbsG: 12, fatG: 33 },
      dinner: emptyTotals,
      snack: emptyTotals,
    },
    carbDetails,
    mealCarbDetails: {
      breakfast: emptyCarbDetails,
      lunch: carbDetails,
      dinner: emptyCarbDetails,
      snack: emptyCarbDetails,
    },
    knownNutrition: {},
    mealKnownNutrition: {
      breakfast: {},
      lunch: {},
      dinner: {},
      snack: {},
    },
    ...overrides,
  };
}

const activePlanDay = dayView({
  goals: { kcal: 2_400, proteinG: 170, carbsG: 40, fatG: 173 },
  goalSource: 'plan',
  planName,
  lastPlan: null,
});

const noPlanDay = dayView({
  goals: {},
  goalSource: 'none',
  planName: null,
  lastPlan: {
    id: 4,
    name: planName,
    weekStart: '2026-11-30',
    completedAt: Date.parse('2026-12-14T21:11:21Z'),
    completedReason: 'manual',
  },
});

function result(data: unknown): Response {
  return Response.json({ result: { data } });
}

function renderDiary(day: Record<string, unknown>, search = '') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({
    links: [
      httpLink({
        url: 'http://healthforge.test/trpc',
        fetch: async (url) => {
          const procedure = new URL(String(url)).pathname.split('/').pop() ?? '';
          switch (procedure) {
            case 'settings.getUnitsDisplay':
              return result({ display: 'us', weight: 'lb' });
            case 'diary.getDay':
              return result(day);
            // the panels around the target line are not under test
            default:
              return result(null);
          }
        },
      }),
    ],
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [`/diary${search}`] }),
  });
  return render(
    <trpc.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </trpc.Provider>,
  );
}

afterEach(cleanup);

it('draws the day against the active plan’s targets', async () => {
  const { container } = renderDiary(activePlanDay, `?date=${date}`);

  const chart = await screen.findByRole('table', { name: 'Daily nutrition comparison' });
  await waitFor(() => expect(within(chart).getByRole('cell', { name: '2,400 kcal' })).toBeTruthy());

  const calories = within(within(chart).getByRole('row', { name: /Calories/ }));
  expect(calories.getByRole('cell', { name: '21% of daily target' })).toBeTruthy();
  expect(calories.getByRole('cell', { name: '507.9 kcal' })).toBeTruthy();
  // kcal, protein, carbs and fat all have a denominator; fiber/net carbs do not
  expect(container.querySelectorAll('.target-bar')).toHaveLength(4);
  expect(screen.queryByText('No active goals — set them')).toBeNull();
  expect(screen.getByText(`Plan targets: ${planName}`)).toBeTruthy();
});

it('states missing goals and names the last plan instead of drawing empty tracks', async () => {
  const { container } = renderDiary(noPlanDay, `?date=${date}`);

  const chart = await screen.findByRole('table', { name: 'Daily nutrition comparison' });
  await waitFor(() => expect(within(chart).getByText('No active goals — set them')).toBeTruthy());

  // nothing is drawn as if it were zero progress
  expect(container.querySelectorAll('.target-bar')).toHaveLength(0);
  expect(container.querySelectorAll('.target-meal-trace')).toHaveLength(0);
  expect(container.querySelectorAll('[data-has-scale]')).toHaveLength(0);
  // the fallback says which plan used to apply, and why it stopped
  expect(
    screen.getByText(
      /Last plan: Week 1 — keto re-entry · week of 2026-11-30 · completed Dec 14 \(manual\)/,
    ),
  ).toBeTruthy();

  // and the row carries the way out of the state
  screen.getByRole('button', { name: 'Set goals' }).click();
  await waitFor(() => expect(screen.getByText('Daily goals')).toBeTruthy());
});

describe('the goals row', () => {
  it('offers to set goals when none exist', async () => {
    renderDiary(noPlanDay, `?date=${date}`);
    expect(await screen.findByRole('button', { name: 'Set daily goals' })).toBeTruthy();
  });

  it('edits fallback goals while a plan is active', async () => {
    renderDiary(activePlanDay, `?date=${date}`);
    expect(await screen.findByRole('button', { name: 'Edit fallback goals' })).toBeTruthy();
  });
});
