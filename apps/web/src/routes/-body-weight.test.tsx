// @vitest-environment jsdom

import type { UnitsDisplay } from '@healthforge/shared/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { httpLink } from '@trpc/client';
import { getQueryKey } from '@trpc/react-query';
import { type ComponentPropsWithoutRef, forwardRef, type ReactNode } from 'react';
import type { ResponsiveContainer } from 'recharts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { trpc } from '../lib/trpc';
import { Route as CheckInRoute } from './checkin';
import { Route as PlansRoute } from './plans';
import { Route as ProgressRoute } from './progress';

// jsdom doesn't lay out the chart. Keep the real plot and give it a viewport.
vi.mock(import('recharts'), async (importOriginal) => {
  const charts = await importOriginal();
  return {
    ...charts,
    ResponsiveContainer: forwardRef<
      HTMLDivElement,
      ComponentPropsWithoutRef<typeof ResponsiveContainer>
    >((props, ref) => <charts.ResponsiveContainer {...props} ref={ref} height={224} width={640} />),
  };
});

const { component: Progress } = ProgressRoute.options;
const { component: CheckIn } = CheckInRoute.options;
const { component: Plans } = PlansRoute.options;
if (!Progress || !CheckIn || !Plans) throw new Error('Missing body-weight route component');
const date = '2026-11-28';
const targets = { kcal: 2300, proteinG: 160, fatG: 75, carbsG: 246 };
const activePlan = {
  id: 1,
  name: 'Active plan',
  status: 'active',
  weekStart: date,
  pushedBy: 'coach',
  rateGoalKgPerWeek: -0.5,
  proteinFloorG: 150,
  targets,
  rationale: 'Steady cut',
};
const queries: Record<string, unknown> = {
  'weight.series': {
    latest: { date, kg: 80 },
    trend: {
      points: [
        { date: '2026-11-27', rawKg: 80.8, trendKg: 80.8 },
        { date, rawKg: 80, trendKg: 80.5 },
      ],
      rateKgPerWeek: -0.5,
    },
  },
  'progress.list': [],
  'weekly.summary': {
    window: { start: '2026-11-22', end: date },
    adherence: [],
    weight: { trendKg: 80.5, rateKgPerWeek: -0.5 },
    expenditure: {
      kcalPerDay: 2450,
      completeness: 1,
      completeDays: 7,
      eligibleDays: 7,
      meanDailyIntakeKcal: 2300,
      deltaTrendKg: -0.75,
      trendSpanDays: 14,
      observedRateKgPerWeek: -0.375,
      tissueEnergyDensityKcalPerKg: 7700,
    },
    suggested: { reason: 'ok', targets, rawKcal: 2300 },
    rateGoalKgPerWeek: -0.5,
    flags: [],
  },
  'weekly.timeOffList': [],
  'plans.active': { plan: activePlan, adherence: [] },
  'plans.list': {
    plans: [
      activePlan,
      { ...activePlan, id: 2, name: 'Past plan', status: 'completed', adherence: [] },
    ],
  },
};

function result(data: unknown): Response {
  return Response.json({ result: { data } });
}

function trpcError(message: string): Response {
  return Response.json({ error: { message, code: -32603 } }, { status: 500 });
}

function delayedResponse() {
  let resolve: (response: Response) => void = () => {
    throw new Error('Response promise not initialized');
  };
  const promise = new Promise<Response>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function renderPages(children: ReactNode, initialDisplay: UnitsDisplay = 'us') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const server = {
    display: initialDisplay,
    readDisplay: vi.fn((): Response | Promise<Response> => result(server.display)),
    saveDisplay: vi.fn((input: { display: UnitsDisplay }): Response | Promise<Response> => {
      server.display = input.display;
      return result(server.display);
    }),
    logWeight: vi.fn((input: { kg: number; date: string }) => result(input)),
  };
  const client = trpc.createClient({
    links: [
      httpLink({
        url: 'http://healthforge.test/trpc',
        fetch: async (url, options) => {
          const procedure = new URL(String(url)).pathname.split('/').pop() ?? '';
          const input = typeof options?.body === 'string' ? JSON.parse(options.body) : undefined;
          switch (procedure) {
            case 'settings.getUnitsDisplay':
              return server.readDisplay();
            case 'settings.setUnitsDisplay':
              return server.saveDisplay(input);
            case 'weight.log':
              return server.logWeight(input);
            default:
              if (!(procedure in queries)) throw new Error(`Unexpected procedure: ${procedure}`);
              return result(queries[procedure]);
          }
        },
      }),
    ],
  });
  render(
    <trpc.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </trpc.Provider>,
  );
  return { ...server, queryClient };
}

afterEach(cleanup);

describe('body-weight display and entry', () => {
  it('keeps a pounds draft while a confirmed setting changes the readouts, then logs kg once', async () => {
    const { readDisplay, saveDisplay, logWeight, queryClient } = renderPages(<Progress />);
    const initial = await screen.findByRole('spinbutton', { name: 'Weight (lb)' });
    expect(await screen.findByText('last: 176.4 lb (80 kg) on 2026-11-28')).toBeTruthy();
    const trendCard = within(screen.getByText('trend now').parentElement as HTMLElement);
    expect(trendCard.getByText('177.5').textContent).toBe('177.5lb');
    expect(screen.getByText('-1.1 lb/week')).toBeTruthy();
    expect(screen.getByText('raw (lb)')).toBeTruthy();
    const chart = screen.getByRole('application');
    fireEvent.focus(chart);
    expect(await screen.findAllByText('178.1')).toHaveLength(2);
    fireEvent.blur(chart);
    fireEvent.change(initial, { target: { value: '181.37' } });

    const staleRead = delayedResponse();
    readDisplay.mockImplementationOnce(() => staleRead.promise);
    await act(async () => {
      void queryClient.invalidateQueries({ queryKey: getQueryKey(trpc.settings.getUnitsDisplay) });
    });
    await waitFor(() => expect(readDisplay).toHaveBeenCalledTimes(2));

    const pendingWrite = delayedResponse();
    saveDisplay.mockImplementationOnce(() => pendingWrite.promise);
    const metric = screen.getByRole('button', { name: 'Metric' }) as HTMLButtonElement;
    const imperial = screen.getByRole('button', { name: 'Imperial' }) as HTMLButtonElement;
    fireEvent.click(metric);
    await waitFor(() => expect(saveDisplay).toHaveBeenCalledExactlyOnceWith({ display: 'metric' }));
    expect(imperial.getAttribute('aria-pressed')).toBe('true');
    expect(metric.getAttribute('aria-pressed')).toBe('false');
    expect(imperial.disabled && metric.disabled).toBe(true);
    expect(screen.getByText('-1.1 lb/week')).toBeTruthy();

    await act(async () => pendingWrite.resolve(result('metric')));
    expect(await screen.findByText('last: 80 kg on 2026-11-28')).toBeTruthy();
    await act(async () => staleRead.resolve(result('us')));
    expect(metric.getAttribute('aria-pressed')).toBe('true');
    expect(trendCard.getByText('80.5').textContent).toBe('80.5kg');
    expect(screen.getByText('-0.5 kg/week')).toBeTruthy();
    expect(screen.getByText('raw (kg)')).toBeTruthy();
    fireEvent.focus(chart);
    fireEvent.keyDown(chart, { key: 'Enter' });
    expect(await screen.findAllByText('80.8')).toHaveLength(2);
    fireEvent.blur(chart);
    const draft = screen.getByRole('spinbutton', { name: 'Weight (lb)' }) as HTMLInputElement;
    expect(draft.value).toBe('181.37');
    expect(logWeight).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    await waitFor(() => expect(logWeight).toHaveBeenCalledTimes(1));
    const payload = logWeight.mock.calls[0]?.[0];
    expect(payload?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(payload?.kg).toBeCloseTo(82.2680481469, 10);
    const next = (await screen.findByRole('spinbutton', {
      name: 'Weight (kg)',
    })) as HTMLInputElement;
    expect(next.value).toBe('');
  });

  it('leaves the selection and the draft unchanged after a failed write, and starts a new draft in the confirmed unit after clearing', async () => {
    const { saveDisplay, logWeight } = renderPages(<Progress />, 'metric');
    const draft = await screen.findByRole('spinbutton', { name: 'Weight (kg)' });
    fireEvent.change(draft, { target: { value: '80' } });
    saveDisplay.mockImplementationOnce(() => trpcError('Setting unavailable'));
    const imperial = screen.getByRole('button', { name: 'Imperial' });
    fireEvent.click(imperial);
    expect((await screen.findByRole('alert')).textContent).toContain('Setting unavailable');
    const metric = screen.getByRole('button', { name: 'Metric' });
    expect(metric.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('last: 80 kg on 2026-11-28')).toBeTruthy();
    expect((draft as HTMLInputElement).value).toBe('80');

    fireEvent.click(imperial);
    expect(await screen.findByText('last: 176.4 lb (80 kg) on 2026-11-28')).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'Weight (kg)' })).toBe(draft);
    fireEvent.click(screen.getByRole('button', { name: 'Clear weigh-in' }));
    const next = screen.getByRole('spinbutton', { name: 'Weight (lb)' }) as HTMLInputElement;
    expect(next.value).toBe('');
    expect(logWeight).not.toHaveBeenCalled();
  });

  it.each([
    { display: 'metric', unit: 'kg', rejected: ['19.99', '400.01'], accepted: ['20', '400'] },
    {
      display: 'us',
      unit: 'lb',
      rejected: ['44.09', '881.85'],
      accepted: ['44.09245243697551', '881.8490487395103'],
    },
  ] as const)('enforces the canonical weight interval for $unit', async (args) => {
    const { logWeight } = renderPages(<Progress />, args.display);
    const input = (await screen.findByRole('spinbutton', {
      name: `Weight (${args.unit})`,
    })) as HTMLInputElement;
    const logButton = () => screen.getByRole('button', { name: 'Log' }) as HTMLButtonElement;
    for (const value of args.rejected) {
      fireEvent.change(input, { target: { value } });
      expect(input.validity.rangeOverflow || input.validity.rangeUnderflow).toBe(true);
      expect(logButton().disabled).toBe(true);
      fireEvent.click(logButton());
    }
    expect(logWeight).not.toHaveBeenCalled();
    for (const [index, value] of args.accepted.entries()) {
      fireEvent.change(input, { target: { value } });
      expect(input.validity.valid).toBe(true);
      expect(logButton().disabled).toBe(false);
      fireEvent.click(logButton());
      await waitFor(() => expect(input.value).toBe(''));
      expect(logWeight.mock.calls[index]?.[0].kg).toBe(index === 0 ? 20 : 400);
    }
  });

  it('uses the same preference for Check-in weight statistics and active and past Plans goals', async () => {
    renderPages(
      <>
        <Progress />
        <CheckIn />
        <Plans />
      </>,
    );
    const trend = await screen.findByRole('heading', { name: 'Weight trend' });
    const statistics = within(trend.closest('section') as HTMLElement);
    expect(statistics.getByText('177.5 lb (80.5 kg)')).toBeTruthy();
    expect(statistics.getByText('-1.1 lb/week')).toBeTruthy();
    expect(screen.getByText('-0.83 lb/week')).toBeTruthy();
    expect(screen.getByText(/Δtrend -1\.65 lb over 14 days/)).toBeTruthy();
    expect(screen.getByText(/a -1\.1 lb\/week goal/)).toBeTruthy();
    expect(await screen.findAllByText(/goal -1\.1 lb\/week · protein floor 150 g/)).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Metric' }));
    expect(await statistics.findByText('80.5 kg')).toBeTruthy();
    expect(statistics.getByText('-0.5 kg/week')).toBeTruthy();
    expect(screen.getByText('-0.37 kg/week')).toBeTruthy();
    expect(screen.getByText(/Δtrend -0\.75 kg over 14 days/)).toBeTruthy();
    expect(screen.getByText(/a -0\.5 kg\/week goal/)).toBeTruthy();
    expect(screen.getAllByText(/goal -0\.5 kg\/week · protein floor 150 g/)).toHaveLength(2);
    expect(screen.getByText(/7700 kcal\/kg/)).toBeTruthy();
  });
});
