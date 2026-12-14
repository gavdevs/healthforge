// @vitest-environment jsdom

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { NAV_PAGES } from '../lib/nav';
import { RootLayout } from './__root';

/**
 * The root layout is the only place navigation is drawn: it renders the masthead
 * itself, not the page, so every route gets the same bar and no page can forget
 * one — or grow a second one (the fixed bottom bar this replaced lived in the
 * `!dashboard` branch of this same component).
 *
 * These tests mount the real `RootLayout` at the app's real addresses, with the
 * page below it stubbed out, so what is asserted is the chrome and not a page:
 * the same header on every route, the right link lit, the bottom bar gone, and
 * `#main` still the skip link's target.
 */

interface RouteUnderTest {
  /** The route's path as TanStack declares it (`$param`, not a value). */
  path: string;
  /** The address the browser is standing on; defaults to `path`. */
  url?: string;
  /** The one nav link that must be lit. */
  active: string;
}

const ROUTES: RouteUnderTest[] = [
  { path: '/diary', active: 'Diary' },
  { path: '/workouts', active: 'Workouts' },
  { path: '/workouts/equipment', active: 'Workouts' },
  { path: '/workouts/history', active: 'Workouts' },
  {
    path: '/workouts/exercise/$exerciseId',
    url: '/workouts/exercise/z-press',
    active: 'Workouts',
  },
  { path: '/plans', active: 'Plans' },
  { path: '/progress', active: 'Progress' },
  { path: '/recipes', active: 'Recipes' },
  { path: '/checkin', active: 'Check-in' },
  { path: '/data', active: 'Data' },
];

/**
 * Mount the real shell standing on `route`, with the page itself stubbed.
 *
 * The tree mirrors the generated one where it matters: the three workout leaves
 * hang off a pathless `/workouts_` parent, which is what makes their route ids
 * `'/workouts_/…'` (and therefore what the wide-shell allowlist in `lib/nav`
 * keys on) instead of `'/workouts/…'`.
 */
async function renderAt(route: RouteUnderTest): Promise<HTMLElement> {
  const rootRoute = createRootRoute({ component: RootLayout });
  const workoutsParent = createRoute({ getParentRoute: () => rootRoute, id: '/workouts_' });
  const page = (fullPath: string) =>
    fullPath === route.path ? () => <div data-testid="page" /> : () => null;

  const topLevel = [
    '/diary',
    '/checkin',
    '/data',
    '/plans',
    '/progress',
    '/recipes',
    '/workouts',
  ].map((path) => createRoute({ getParentRoute: () => rootRoute, path, component: page(path) }));
  const workoutLeaves = [
    createRoute({
      getParentRoute: () => workoutsParent,
      path: 'equipment',
      component: page('/workouts/equipment'),
    }),
    createRoute({
      getParentRoute: () => workoutsParent,
      path: 'history',
      component: page('/workouts/history'),
    }),
    createRoute({
      getParentRoute: () => workoutsParent,
      path: 'exercise/$exerciseId',
      component: page('/workouts/exercise/$exerciseId'),
    }),
  ];

  const router = createRouter({
    routeTree: rootRoute.addChildren([...topLevel, workoutsParent.addChildren(workoutLeaves)]),
    history: createMemoryHistory({ initialEntries: [route.url ?? route.path] }),
    // jsdom has no scroll container to restore and it is not what is under test
    scrollRestoration: false,
  });
  await router.load();

  const result = render(<RouterProvider router={router} />);
  await waitFor(() => {
    expect(result.getByRole('banner')).toBeTruthy();
  });
  return result.container;
}

/** The header with the active-link markers stripped — what must not vary by route. */
function chrome(html: string): string {
  return html
    .split(' target-nav-active')
    .join('')
    .split(' active"')
    .join('"')
    .split(' data-status="active"')
    .join('')
    .split(' aria-current="page"')
    .join('');
}

afterEach(() => {
  cleanup();
});

it('draws the masthead — and nothing else — as the shell’s first element on every route', async () => {
  for (const route of ROUTES) {
    const container = await renderAt(route);

    const header = container.querySelector('header');
    expect(header?.className).toBe('target-mast');
    // focus order starts at the header: it is the shell's first element
    expect(header?.parentElement?.firstElementChild).toBe(header);

    const chromeIn = header as HTMLElement;
    const nav = within(chromeIn).getByRole('navigation', { name: 'Main' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(NAV_PAGES.map((page) => page.label));
    expect(
      links
        .filter((link) => link.className.includes('target-nav-active'))
        .map((l) => l.textContent),
    ).toEqual([route.active]);

    // the wordmark, and the skip link that still points at the one <main>
    expect(within(chromeIn).getByRole('link', { name: 'HealthForge' })).toBeTruthy();
    const skip = within(chromeIn).getByRole('link', { name: 'Skip to content' });
    expect(skip.getAttribute('href')).toBe('#main');
    expect(screen.getByRole('main').id).toBe('main');

    cleanup();
  }
});

it('renders the same chrome on the diary and on a workout page', async () => {
  const diary = chrome(
    (await renderAt(ROUTES[0] as RouteUnderTest)).querySelector('header')?.outerHTML ?? '',
  );
  cleanup();
  const equipment = chrome(
    (await renderAt(ROUTES[2] as RouteUnderTest)).querySelector('header')?.outerHTML ?? '',
  );
  cleanup();

  expect(equipment).toBe(diary);
  expect(diary).toContain('target-nav-links');
});

it('has deleted the fixed bottom bar, not hidden it', async () => {
  for (const route of ROUTES) {
    const container = await renderAt(route);

    // the nav element the shell used to glue to the viewport bottom
    expect(container.querySelector('.fixed.inset-x-0.bottom-0')).toBeNull();
    expect(container.querySelector('[class*="bottom-0"]')).toBeNull();
    // the bottom space that only existed to clear it
    expect(container.querySelector('main')?.className ?? '').not.toContain('pb-24');
    expect(container.querySelector('[class*="pb-24"]')).toBeNull();

    cleanup();
  }
});
