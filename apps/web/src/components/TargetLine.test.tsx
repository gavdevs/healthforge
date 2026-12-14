// @vitest-environment jsdom

import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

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

it('states missing goals in one row and draws no empty zero tracks', () => {
  const onSetGoals = vi.fn();
  const { container, rerender } = render(
    <TargetLine day={day} goals={undefined} meal={undefined} onSetGoals={onSetGoals} />,
  );
  expect(screen.getByText('No active goals — set them')).toBeTruthy();
  expect(container.querySelectorAll('.target-bar')).toHaveLength(0);
  expect(container.querySelectorAll('[data-has-scale]')).toHaveLength(0);
  // the row carries the way out of the state
  screen.getByRole('button', { name: 'Set goals' }).click();
  expect(onSetGoals).toHaveBeenCalledTimes(1);

  // zero is not a denominator either — `{kcal: 0}` sets no goal
  rerender(
    <TargetLine
      day={day}
      goals={{ kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 }}
      meal={undefined}
      onSetGoals={onSetGoals}
    />,
  );
  expect(screen.getByText('No active goals — set them')).toBeTruthy();
  expect(container.querySelectorAll('.target-bar')).toHaveLength(0);

  // one real target brings the table back; rows without one keep saying so
  rerender(<TargetLine day={day} goals={{ kcal: 800 }} meal={undefined} />);
  expect(screen.queryByText('No active goals — set them')).toBeNull();
  expect(container.querySelectorAll('.target-bar')).toHaveLength(1);
  expect(
    within(screen.getByRole('row', { name: /Protein/ })).getByRole('cell', { name: 'No target' }),
  ).toBeTruthy();
});

it('distinguishes zero, legacy unknown amounts, and unavailable targets', () => {
  const { rerender } = render(
    <TargetLine day={day} goals={{ kcal: 2000, proteinG: 0 }} meal={undefined} />,
  );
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

const mixedDay: NutritionRead = {
  entryCount: 3,
  knownNutrition: {
    carbsG: { amount: 17.15, count: 2 },
    fiberG: { amount: 3.24, count: 1 },
    sugarAlcoholG: { amount: 2, count: 1 },
    netCarbs: { amount: 6, count: 1, beforeSugarAlcoholsCount: 1 },
  },
};

it('subtracts the displayed day operands in the chart and expanded breakdown', () => {
  render(
    <>
      <TargetLine day={mixedDay} goals={{ kcal: 2000 }} meal={undefined} />
      <CarbBreakdown read={mixedDay} label="Day carbs" />
    </>,
  );
  const chart = within(screen.getByRole('table'));
  expect(chart.getByRole('row', { name: /Total carbs.*17\.2 g.*2 of 3 entries/ })).toBeTruthy();
  expect(chart.getByRole('row', { name: /Fiber.*3\.2 g.*1 of 3 entries/ })).toBeTruthy();
  expect(chart.getByRole('row', { name: /Net carbs.*14 g.*Partial inputs/ })).toBeTruthy();

  screen.getByText('Carbohydrate detail', { exact: false }).click();
  const [carbs, fiber, alcohol, net] = screen.getAllByRole('definition');
  expect(carbs?.textContent).toMatch(/17\.2 g.*2 of 3 entries/);
  expect(fiber?.textContent).toMatch(/3\.2 g.*1 of 3 entries/);
  expect(alcohol?.textContent).toMatch(/2 g.*1 of 3 entries/);
  expect(net?.textContent).toMatch(/14 g.*Partial inputs/);
  expect(screen.queryByText(/estimated|before sugar alcohols/i)).toBeNull();
});

it.each([
  [7, null, 'Not available', 'Net carbs unavailable'],
  [null, 2, 'Not available', 'Net carbs unavailable'],
  [7.05, 0, '7.1 g', '7.1 g net carbs'],
  [0, 2, '-2 g', '-2 g net carbs'],
  [0, 0, '0 g', '0 g net carbs'],
] as const)(
  'uses the meal’s own carbs (%s) and fiber (%s), distinguishing missing from zero',
  (carbs, fiber, expanded, collapsed) => {
    const meal: NutritionRead = {
      entryCount: 1,
      knownNutrition: {
        carbsG: { amount: carbs, count: carbs === null ? 0 : 1 },
        fiberG: { amount: fiber, count: fiber === null ? 0 : 1 },
        netCarbs: { amount: 1, count: 1, beforeSugarAlcoholsCount: 0 },
      },
    };
    render(<CarbBreakdown read={meal} label="Breakfast carbs" />);
    expect(screen.getByText(collapsed)).toBeTruthy();
    screen.getByText('Carbohydrate detail', { exact: false }).click();
    const net = screen.getAllByRole('definition')[3];
    expect(net?.textContent).toBe(expanded);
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
