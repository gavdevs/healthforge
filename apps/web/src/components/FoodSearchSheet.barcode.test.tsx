// @vitest-environment jsdom
//
// P9 AC3/AC4: the scan affordance exists only where the browser can decode, it
// degrades to typed entry everywhere else, and a scanned code lands in exactly
// the same place a typed one does — the search field's own barcode query.
//
// tRPC is faked at the client module: the api's barcode chain is covered by the
// api suite (food-data-quality + mcp). What is pinned here is the UI contract —
// one code path, no dead control, and an honest miss.

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FoodSearchSheet } from './FoodSearchSheet';

const product = {
  id: 41,
  source: 'off' as const,
  sourceRef: '5449000000996',
  barcode: '5449000000996',
  name: 'Coca-Cola Classic',
  brand: 'Coca-Cola',
  provenance: 'label' as const,
  nutrientCount: 9,
  per100g: { kcal: 42, proteinG: 0, carbsG: 10.6, fatG: 0, sodiumMg: 4 },
  portions: [{ name: '1 can', grams: 330 }],
  isFavorite: false,
  verified: false,
};

const h = vi.hoisted(() => ({
  state: {
    supported: true,
    lookup: null as unknown,
    onDetect: null as ((code: string) => void) | null,
  },
  calls: {
    lookup: [] as string[],
    lookupEnabled: [] as boolean[],
    live: [] as string[],
    local: [] as string[],
    scans: 0,
    stops: 0,
  },
}));

vi.mock('../lib/trpc', () => {
  const foods = {
    searchLocal: {
      useQuery: (input: { query: string }, opts?: { enabled?: boolean }) => {
        if (opts?.enabled !== false) h.calls.local.push(input.query);
        return { data: undefined, isFetching: false, isFetched: true };
      },
    },
    searchLive: {
      useQuery: (input: { query: string }, opts?: { enabled?: boolean }) => {
        if (opts?.enabled !== false) h.calls.live.push(input.query);
        return { data: [], isFetching: false, isFetched: true };
      },
    },
    lookupBarcode: {
      useQuery: (input: { barcode: string }, opts?: { enabled?: boolean }) => {
        h.calls.lookupEnabled.push(opts?.enabled !== false);
        if (opts?.enabled === false) {
          return { data: undefined, isFetching: false, isError: false };
        }
        h.calls.lookup.push(input.barcode);
        return { data: h.state.lookup ?? undefined, isFetching: false, isError: false };
      },
    },
    recents: { useQuery: () => ({ data: [], isFetched: true }) },
    favorites: { useQuery: () => ({ data: [] }) },
    setFavorite: { useMutation: () => ({ mutate: () => undefined }) },
    select: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
    createCustom: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
    updateCustom: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
    cachedAlternatives: { fetch: async () => [] },
    portions: { useQuery: () => ({ data: undefined, isFetching: false }) },
  };
  const utils = {
    foods: {
      searchLocal: { invalidate: () => undefined },
      searchLive: { invalidate: () => undefined },
      favorites: { invalidate: () => undefined },
      recents: { invalidate: () => undefined },
    },
  };
  return { trpc: { useUtils: () => utils, foods } };
});

// the camera + decoder are the browser's job; here the scanner is a stub that
// hands the sheet a code the way a real decode would
vi.mock('../lib/barcodeScan', () => ({
  barcodeScanSupport: () => ({
    supported: h.state.supported,
    reason: h.state.supported
      ? null
      : 'this browser cannot scan barcodes (no BarcodeDetector — Safari and Firefox do not ship one) — type the code instead',
  }),
  startBarcodeScan: async (opts: { onDetect: (code: string) => void }) => {
    h.calls.scans += 1;
    h.state.onDetect = opts.onDetect;
    return {
      stop: () => {
        h.calls.stops += 1;
      },
    };
  },
}));

function renderSheet(): void {
  render(<FoodSearchSheet date="2026-12-01" mealType="lunch" onDone={() => undefined} />);
}

const field = (): HTMLInputElement =>
  screen.getByPlaceholderText(/or a barcode/i) as HTMLInputElement;

beforeEach(() => {
  h.state.supported = true;
  h.state.lookup = null;
  h.state.onDetect = null;
  h.calls.lookup = [];
  h.calls.lookupEnabled = [];
  h.calls.live = [];
  h.calls.local = [];
  h.calls.scans = 0;
  h.calls.stops = 0;
});

describe('the scan affordance (P9)', () => {
  it('is absent, with the reason stated, where the browser cannot decode', () => {
    h.state.supported = false;
    renderSheet();
    expect(screen.queryByRole('button', { name: /scan a barcode/i })).toBeNull();
    expect(screen.getByText(/cannot scan barcodes/i)).toBeTruthy();
    // typed entry is still the fallback: the field is there and works
    expect(field()).toBeTruthy();
  });

  it('is present on a detector-capable browser and opens the camera pane', async () => {
    renderSheet();
    const button = screen.getByRole('button', { name: /scan a barcode/i });
    fireEvent.click(button);
    expect(screen.getByLabelText(/barcode camera preview/i)).toBeTruthy();
    await waitFor(() => expect(h.calls.scans).toBe(1));
  });

  it('lands a scanned code exactly where a typed barcode lands — one code path', async () => {
    h.state.lookup = {
      found: true,
      barcode: '5449000000996',
      gtin13: '5449000000996',
      via: 'off',
      food: product,
      attempts: [],
      note: null,
    };
    renderSheet();

    fireEvent.click(screen.getByRole('button', { name: /scan a barcode/i }));
    await waitFor(() => expect(h.state.onDetect).not.toBeNull());
    act(() => h.state.onDetect?.('5449000000996'));

    // the scanner wrote into the field…
    await waitFor(() => expect(field().value).toBe('5449000000996'));
    // …and the same lookup procedure answered (the typed case below is identical)
    expect(h.calls.lookup).toEqual(['5449000000996']);
    expect(screen.getByText('Coca-Cola Classic')).toBeTruthy();
    // the camera pane is gone, and the stream was released
    expect(screen.queryByLabelText(/barcode camera preview/i)).toBeNull();
    expect(h.calls.stops).toBe(1);
  });

  it('resolves a typed barcode with the one-product procedure, never the live search list', () => {
    h.state.lookup = {
      found: true,
      barcode: '5449000000996',
      gtin13: '5449000000996',
      via: 'cache',
      food: product,
      attempts: [],
      note: null,
    };
    renderSheet();

    fireEvent.change(field(), { target: { value: '5449000000996' } });

    expect(h.calls.lookup).toEqual(['5449000000996']);
    // a barcode is never fanned out to the three-source list
    expect(h.calls.live).toEqual([]);
    expect(h.calls.local).toEqual([]);
    expect(screen.getByText('Coca-Cola Classic')).toBeTruthy();
    expect(screen.getByText(/cached — instant, offline-safe/i)).toBeTruthy();
  });

  it('states an honest miss and offers a custom food instead of an error', () => {
    h.state.lookup = {
      found: false,
      barcode: '0009999999999',
      gtin13: '0009999999999',
      via: null,
      food: null,
      attempts: [
        { source: 'off', available: true, reason: null },
        {
          source: 'fatsecret',
          available: false,
          reason: 'FatSecret is unavailable right now: HTTP 503',
        },
      ],
      note: 'no product for that barcode in Open Food Facts or FatSecret — add it as a custom food from its label, or log a quick entry with the numbers you know',
    };
    renderSheet();

    fireEvent.change(field(), { target: { value: '0009999999999' } });

    expect(screen.getByText(/add it as a custom food from its label/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /add it as a custom food/i })).toBeTruthy();
    // the source that could not answer is named, not hidden
    expect(screen.getByText(/HTTP 503/)).toBeTruthy();
    expect(screen.queryByText(/is not cached locally/i)).toBeNull();
    // and the custom-food form is one tap away
    fireEvent.click(screen.getByRole('button', { name: /add it as a custom food/i }));
    expect(screen.getByRole('dialog', { name: /custom food/i })).toBeTruthy();
  });
});
