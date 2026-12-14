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
  // the two addresses the rebuild adds (design.md D3). They are not on disk
  // yet; they are here so the shell's decision is proved against them rather
  // than discovered by W6.
  {
    path: '/workouts/session/$ref',
    url: '/workouts/session/6f1c0b7e',
    active: 'Workouts',
  },
  {
    path: '/workouts/session/$ref/set/$position',
    url: '/workouts/session/6f1c0b7e/set/2',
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
 * Every page is registered at the root with its public path, so the addresses
 * below are the addresses the browser stands on and the ids are the ordinary
 * `'/workouts/…'` shape. The id shape that three routes on disk actually have —
 * `'/workouts_/…'`, from the trailing underscore in `workouts_.equipment.tsx` —
 * is pinned in `lib/nav.test.ts` against the ids in `routeTree.gen.ts`, because
 * TanStack will not let a synthetic route carry a parent-relative id and an
 * absolute path at the same time. Both shapes go through the same prefix match.
 *
 * The session and set addresses do not exist on disk yet (they are W6). They are
 * in the tree so the shell's decision is proved against them now, rather than
 * discovered by the card that adds them.
 */
async function renderAt(route: RouteUnderTest): Promise<HTMLElement> {
  const rootRoute = createRootRoute({ component: RootLayout });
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
    '/workouts/equipment',
    '/workouts/history',
    '/workouts/exercise/$exerciseId',
    '/workouts/session/$ref',
    '/workouts/session/$ref/set/$position',
  ].map((path) => createRoute({ getParentRoute: () => rootRoute, path, component: page(path) }));

  const router = createRouter({
    routeTree: rootRoute.addChildren(topLevel),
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

/**
 * Which container each kind of route gets (lib/nav's `shellFor`, and this card's
 * acceptance line: 1 309.8 px at 1440 / 358 px at 390 is a property of the
 * shell, so it must be the shell — not each page — that decides the width).
 *
 * `self` pages bring `.target-dashboard`; the appliance gives every `/workouts*`
 * page exactly one `.tl-work` column; every other page brings its own
 * `.page-frame` and gets no container from the shell at all.
 */
it('puts the whole workout family in one appliance column, and the diary in its own', async () => {
  const workouts = [
    '/workouts',
    '/workouts/equipment',
    '/workouts/history',
    '/workouts/exercise/$exerciseId',
    '/workouts/session/$ref',
    '/workouts/session/$ref/set/$position',
  ];

  for (const route of ROUTES.filter((r) => workouts.includes(r.path))) {
    const container = await renderAt(route);

    const shell = container.firstElementChild;
    expect(shell?.className, route.path).toBe('target-line-shell');
    // one column, not one per page: the page itself is inside it
    const columns = container.querySelectorAll('.tl-work');
    expect(columns.length, route.path).toBe(1);
    expect(columns[0]?.querySelector('[data-testid="page"]'), route.path).toBeTruthy();
    // the phone column is what this replaced, and it must not be here as well
    expect(container.querySelector('.max-w-2xl')).toBeNull();

    cleanup();
  }

  // the diary keeps drawing its own column: no second one is added around it
  const diary = await renderAt(ROUTES[0] as RouteUnderTest);
  expect(diary.firstElementChild?.className).toBe('target-line-shell');
  expect(diary.querySelector('.tl-work')).toBeNull();
  cleanup();

  // and a page outside the diary/workouts shells is not given a container at
  // all: it brings its own `.page-frame` and the shell only draws the masthead
  const progress = await renderAt(ROUTES.find((r) => r.path === '/progress') as RouteUnderTest);
  expect(progress.firstElementChild?.className).toBe('flex min-h-dvh w-full flex-col');
  expect(progress.querySelector('.tl-work')).toBeNull();
  expect(progress.querySelector('.max-w-2xl')).toBeNull();
  expect(progress.querySelector('main')?.firstElementChild?.getAttribute('data-testid')).toBe(
    'page',
  );
  cleanup();
});

/**
 * The shell never caps a page (owner decision, 2026-12-14).
 *
 * It used to wrap every route that was not the diary or the workout family in
 * `mx-auto w-full max-w-2xl` — a 672 px column at 1440. That branch is gone, so
 * this test asserts the *absence*: no capped wrapper anywhere, and the outlet is
 * `main`'s only child on every route (inside `.tl-work` for the workout family,
 * bare for the pages that own their own frame).
 *
 * jsdom computes no layout, so the widths are measured in a real browser; what
 * is asserted here is the thing that made the widths wrong — the wrapper.
 */
it('never caps a page in the old max-w-2xl column', async () => {
  for (const route of ROUTES) {
    const container = await renderAt(route);

    expect(container.querySelector('.max-w-2xl'), route.path).toBeNull();
    expect(container.querySelector('.mx-auto'), route.path).toBeNull();
    expect(container.querySelector('[class*="max-w-"]'), route.path).toBeNull();

    const main = container.querySelector('main');
    expect(main?.children.length, route.path).toBe(1);

    if (route.path.startsWith('/workouts')) {
      // the appliance supplies the container itself, and it is the only one
      expect(main?.firstElementChild?.className, route.path).toBe('tl-work');
    } else {
      // the page is `main`'s direct child: it owns its own full-width frame
      expect(main?.firstElementChild?.getAttribute('data-testid'), route.path).toBe('page');
    }

    cleanup();
  }
});
