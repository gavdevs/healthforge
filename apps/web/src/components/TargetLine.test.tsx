// @vitest-environment jsdom

import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';

import { CarbBreakdown, type NutritionRead, TargetLine } from './TargetLine';

const day: NutritionRead = {
  entryCount: 3,
  reportedTotals: { kcal: 600, proteinG: 0, carbsG: 48, fatG: null },
  carbDetails: {
    totalCarbsG: 48,
    fiberG: 8,
    sugarAlcoholG: null,
    beforeSugarAlcoholsG: 40,
    netCarbsG: null,
  },
};

it('compares the meal against the same target without replacing the full-day totals', () => {
  const goals = { kcal: 800, proteinG: 80, carbsG: 90 };
  const meal: NutritionRead = {
    entryCount: 1,
    reportedTotals: { kcal: 200, proteinG: 0, carbsG: 20, fatG: 5 },
  };
  const { rerender } = render(<TargetLine day={day} goals={goals} meal={meal} />);
  const calories = within(screen.getByRole('row', { name: /Calories/ }));
  expect(
    calories.getByRole('cell', { name: '75% of daily target; meal trace 25% of daily target' }),
  ).toBeTruthy();
  expect(calories.getByRole('cell', { name: '600 kcal' })).toBeTruthy();

  rerender(<TargetLine day={day} goals={goals} meal={undefined} />);
  expect(calories.getByRole('cell', { name: '75% of daily target' })).toBeTruthy();
  expect(calories.getByRole('cell', { name: '600 kcal' })).toBeTruthy();
});

it('distinguishes zero, legacy unknown amounts, and unavailable targets', () => {
  const { rerender } = render(<TargetLine day={day} goals={{ proteinG: 0 }} meal={undefined} />);
  const protein = within(screen.getByRole('row', { name: /Protein/ }));
  expect(protein.getAllByRole('cell', { name: '0 g' })).toHaveLength(3);
  expect(protein.getByRole('cell', { name: 'No percentage comparison' })).toBeTruthy();
  const fat = within(screen.getByRole('row', { name: /Fat/ }));
  expect(fat.getByRole('cell', { name: 'Not reported' })).toBeTruthy();
  expect(fat.getByRole('cell', { name: 'No target' })).toBeTruthy();

  rerender(<TargetLine day={{ entryCount: 3 }} goals={{ proteinG: 20 }} meal={undefined} />);
  expect(protein.getByRole('cell', { name: 'Not reported' })).toBeTruthy();
  rerender(<TargetLine day={{ entryCount: 0 }} goals={{ proteinG: 20 }} meal={undefined} />);
  expect(protein.getByRole('cell', { name: '0% of daily target' })).toBeTruthy();
  expect(protein.getByRole('cell', { name: '0 g' })).toBeTruthy();
});

it.each([
  ['Breakfast carbs', 1, 14, 1, 3, 1, 2, 1, 9, 1, 0, '9 g', 'Exact'],
  ['Lunch carbs', 2, 20, 2, 3, 1, 2, 1, 9, 1, 0, '9 g', 'Subtotal · 1 of 2 entries'],
  ['Dinner carbs', 1, 8, 1, 2, 1, 0, 1, 8, 1, 0, '8 g', 'Exact'],
  ['Snacks carbs', 2, 4, 1, 0, 1, null, 0, 4, 1, 1, '4 g', /Subtotal.*Before sugar alcohols/i],
  ['Day carbs', 6, 46, 5, 8, 4, 4, 3, 30, 4, 1, '30 g', /Subtotal.*Before sugar alcohols/i],
  ['Day carbs', 1, 4, 1, 1, 1, null, 0, 3, 1, 1, '3 g', 'Before sugar alcohols'],
  ['Day carbs', 1, 4, 1, null, 0, null, 0, null, 0, 0, 'Not available', /Missing or unresolved/i],
] as const)(
  'renders the fourth carb detail on its supported basis: %s (%i entries)',
  (label, entryCount, carbs, carbCount, fiber, fiberCount, alcohol, alcoholCount, net, netCount, beforeCount, value, qualifier) => {
    const read = {
      entryCount,
      knownNutrition: {
        carbsG: { amount: carbs, count: carbCount },
        fiberG: { amount: fiber, count: fiberCount },
        sugarAlcoholG: { amount: alcohol, count: alcoholCount },
        netCarbs: { amount: net, count: netCount, beforeSugarAlcoholsCount: beforeCount },
      },
    };
    render(<CarbBreakdown read={read} label={label} />);
    screen.getByText('Carbohydrate detail', { exact: false }).click();
    const terms = screen.getAllByRole('term');
    expect(terms.map((term) => term.textContent)).toEqual([
      'Total carbs',
      'Fiber',
      'Reported sugar alcohols',
      'Net carbs',
    ]);
    const [carbCell, fiberCell, alcoholCell, netCell] = screen.getAllByRole('definition');
    expect(carbCell?.textContent).toContain(`${carbs} g`);
    if (carbCount < entryCount)
      expect(carbCell?.textContent).toContain(`${carbCount} of ${entryCount}`);
    expect(fiberCell?.textContent).toContain(fiber === null ? 'Not reported' : `${fiber} g`);
    if (fiberCount && fiberCount < entryCount)
      expect(fiberCell?.textContent).toContain(`${fiberCount} of ${entryCount}`);
    expect(alcoholCell?.textContent).toContain(alcohol === null ? 'Not reported' : `${alcohol} g`);
    if (!netCell) throw new Error('Missing fourth carb detail');
    expect(within(netCell).getByText(value)).toBeTruthy();
    expect(within(netCell).getByText(qualifier)).toBeTruthy();
  },
);

it('shows partial logged amounts and a selected meal’s fiber without claiming full target progress', () => {
  const mixed = {
    entryCount: 3,
    knownNutrition: {
      proteinG: { amount: 0, count: 1 },
      carbsG: { amount: 12, count: 2 },
      fiberG: { amount: 2, count: 1 },
    },
  };
  const meal = { entryCount: 2, knownNutrition: { fiberG: { amount: 0, count: 1 } } };
  render(<TargetLine day={mixed} goals={{ carbsG: 20 }} meal={meal} />);
  const carbs = within(screen.getByRole('row', { name: /^Total carbs/ }));
  expect(carbs.getByText('12 g')).toBeTruthy();
  expect(carbs.getByText(/2 of 3 entries/)).toBeTruthy();
  expect(
    carbs.getByRole('cell', { name: '60% of daily target from reported entries' }),
  ).toBeTruthy();
  expect(carbs.getByRole('cell', { name: 'Not comparable' })).toBeTruthy();
  const fiber = within(screen.getByRole('row', { name: /^Fiber/ }));
  expect(fiber.getByText(/Meal: 0 g/)).toBeTruthy();
  expect(within(screen.getByRole('row', { name: /^Protein/ })).getByText('0 g')).toBeTruthy();
  expect(
    within(screen.getByRole('row', { name: /^Fat/ })).getByRole('cell', { name: 'Not reported' }),
  ).toBeTruthy();
});
