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

it('does not present the before-sugar-alcohol subtotal as exact net carbs', () => {
  const { rerender } = render(<CarbBreakdown read={day} label="Day carbs" />);
  expect(screen.getByText(/40 g before sugar alcohols · exact net carbs unavailable/)).toBeTruthy();

  rerender(<CarbBreakdown read={{ entryCount: 1 }} label="Day carbs" />);
  expect(screen.getByText('Exact net carbs unavailable')).toBeTruthy();
  expect(screen.queryByText(/before sugar alcohols/)).toBeNull();

  rerender(
    <CarbBreakdown
      label="Day carbs"
      read={{
        entryCount: 1,
        carbDetails: {
          totalCarbsG: 10,
          fiberG: 10,
          sugarAlcoholG: 0,
          beforeSugarAlcoholsG: 0,
          netCarbsG: 0,
        },
      }}
    />,
  );
  expect(screen.getByText('0 g net carbs')).toBeTruthy();
});
