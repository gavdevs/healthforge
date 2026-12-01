// @vitest-environment jsdom
// P11: every live row keeps its source badge visible, and a cached fallback row
// says so — the badge is the transparency the tier ordering relies on.
// P14: a bundled row says "on-device", and a pack answer states it carries
// kcal only — never zeros for macros the label did not state.

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { LiveFoodRow, PackFoodRow } from './FoodRows';

const food = {
  source: 'usda' as const,
  sourceRef: '2759004',
  name: 'Lunchmeat, chicken breast, sliced',
  brand: null,
  barcode: null,
  provenance: 'lab' as const,
  nutrientCount: 9,
  per100g: { kcal: 141 },
  portions: [],
  cached: true,
};

describe('LiveFoodRow (P11 badges)', () => {
  it('renders the source badge and the cached marker for a fallback row', () => {
    render(<LiveFoodRow food={food} sourceTag="USDA FDC" onPick={() => {}} />);
    expect(screen.getByText('USDA FDC')).toBeTruthy();
    expect(screen.getByText(/cached — still pickable/)).toBeTruthy();
    expect(screen.getByText('LAB')).toBeTruthy();
  });
});

describe('LiveFoodRow (P14, bundled)', () => {
  it('marks a bundled row as on-device, never as cached', () => {
    render(
      <LiveFoodRow
        food={{ ...food, bundled: true, cached: false }}
        sourceTag="USDA FDC"
        onPick={() => {}}
      />,
    );
    expect(screen.getByText(/bundled — on-device/)).toBeTruthy();
    expect(screen.queryByText(/cached — still pickable/)).toBeNull();
  });
});

describe('PackFoodRow (P14, kcal-only honesty)', () => {
  it('states kcal-only, carries the serving, and offers quick entry + live continuation', () => {
    render(
      <PackFoodRow
        hit={{
          barcode: '0012345678905',
          name: 'Granola bar, chocolate chip',
          brand: 'Acme',
          kcalPerServing: 180,
          servingDescription: '1 bar',
        }}
        onQuickEntry={() => {}}
        onFetchMacros={() => {}}
      />,
    );
    expect(screen.getByText('Granola bar, chocolate chip')).toBeTruthy();
    expect(screen.getByText(/kcal only — no macro data/)).toBeTruthy();
    expect(screen.getByText('180 kcal/serving')).toBeTruthy();
    expect(screen.getByRole('button', { name: /quick entry/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /fetch full macros/i })).toBeTruthy();
  });
});
