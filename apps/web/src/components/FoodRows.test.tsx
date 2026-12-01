// @vitest-environment jsdom
// P11: every live row keeps its source badge visible, and a cached fallback row
// says so — the badge is the transparency the tier ordering relies on.

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { LiveFoodRow } from './FoodRows';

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
