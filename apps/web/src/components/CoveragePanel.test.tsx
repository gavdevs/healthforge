// @vitest-environment jsdom

import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { CoveragePanel } from './CoveragePanel';

vi.mock('../lib/trpc', () => {
  const calcium = {
    key: 'calcium',
    name: 'Calcium',
    unit: 'mg',
    dv: 1300,
    kind: 'goal',
  };
  const iron = {
    key: 'iron',
    name: 'Iron',
    unit: 'mg',
    dv: 18,
    kind: 'goal',
  };
  return {
    trpc: {
      coverage: {
        day: {
          useQuery: () => ({
            data: {
              basis: 'day',
              carriedCount: 1,
              referenceCount: 2,
              entryCount: 2,
              rows: [
                { ...calcium, amount: 0, pct: 0, carried: true, reportCount: 1 },
                { ...iron, amount: 0, pct: 0, carried: false, reportCount: 0 },
              ],
            },
          }),
        },
        week: {
          useQuery: () => ({
            data: {
              basis: 'week',
              carriedCount: 1,
              referenceCount: 2,
              rows: [
                { ...calcium, amount: 650, pct: 50, carried: true },
                { ...iron, amount: 0, pct: 0, carried: false },
              ],
            },
          }),
        },
      },
    },
  };
});

it('keeps reporting completeness separate from DV progress, including legacy week data', () => {
  render(<CoveragePanel date="2026-12-02" />);
  const calcium = within(
    screen.getByRole('heading', { name: 'Calcium' }).closest('li') as HTMLElement,
  );
  const iron = within(screen.getByRole('heading', { name: 'Iron' }).closest('li') as HTMLElement);
  expect(calcium.getByText('0% DV')).toBeTruthy();
  expect(calcium.getByText('Reported by 1/2 entries · subtotal')).toBeTruthy();
  expect(iron.getByText('No DV comparison')).toBeTruthy();
  expect(iron.getByText('Not reported (0/2 entries)')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '7-day avg' }));
  expect(calcium.getByText('50% DV')).toBeTruthy();
  expect(calcium.getByText('Reported')).toBeTruthy();
  expect(iron.getByText('Not reported')).toBeTruthy();
  expect(screen.getByText(/amounts averaged per day/)).toBeTruthy();
});
