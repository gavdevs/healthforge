// @vitest-environment jsdom
// P12 display test: the quantity sheet labels portions in the display unit
// (grams stay the truth, and the grams input never changes unit), and the
// label flips with the preference.

import type { FoodCard } from '@healthforge/shared/schemas';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuantitySheet } from './QuantitySheet';

const h = vi.hoisted(() => ({ display: 'us' as 'us' | 'metric' }));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      diary: { getDay: { invalidate: (): void => undefined } },
      foods: { recents: { invalidate: (): void => undefined } },
    }),
    diary: {
      logFood: {
        useMutation: () => ({
          mutate: (): void => undefined,
          isPending: false,
          isError: false,
          error: null,
        }),
      },
    },
    settings: {
      getUnitsDisplay: { useQuery: () => ({ data: h.display }) },
    },
  },
}));

const porkChop: FoodCard = {
  id: 1,
  source: 'usda',
  sourceRef: '333333',
  barcode: null,
  name: 'Pork, fresh, loin, top loin (chops), boneless, raw',
  brand: null,
  provenance: 'lab',
  nutrientCount: 7,
  per100g: { kcal: 192, proteinG: 20.9, carbsG: 0, fatG: 12.4 },
  portions: [
    { name: '1 chop', grams: 151 },
    { name: '3 oz', grams: 85 },
  ],
  isFavorite: false,
  verified: false,
  sourceUrl: null,
};

function renderSheet(): void {
  render(
    <QuantitySheet
      food={porkChop}
      mealType="dinner"
      date="2026-12-01"
      onLogged={() => undefined}
      onBack={() => undefined}
    />,
  );
}

describe('QuantitySheet — US display units (P12)', () => {
  it('labels a bare portion with its US weight and keeps the grams', () => {
    h.display = 'us';
    renderSheet();
    expect(screen.getByText('1 chop (5.3 oz · 151 g)')).toBeTruthy();
    // a portion named with its own unit keeps that wording
    expect(screen.getByText('3 oz (85 g)')).toBeTruthy();
    // the input is still grams — never converted
    const grams = screen.getByRole('spinbutton') as HTMLInputElement;
    expect(grams.value).toBe('100');
    expect(screen.getByText('grams')).toBeTruthy();
  });

  it('switching the preference to metric re-labels the same portions', () => {
    h.display = 'metric';
    renderSheet();
    expect(screen.getByText('1 chop (151 g)')).toBeTruthy();
    expect(screen.getByText('3 oz (85 g)')).toBeTruthy();
  });
});
