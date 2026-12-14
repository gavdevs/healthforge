// The masthead's navigation — one entry per live page, in reading order. The
// masthead is drawn once by the root layout (components/AppMasthead.tsx) on
// every route, so this list is the only place the bar's links are declared.
// P2 adds the weekly Check-in (the review surface), P3 the Workouts guided log;
// P6 adds Data (export/import — NFR-4's owner surface).
export const NAV_PAGES = [
  { to: '/diary', label: 'Diary' },
  { to: '/checkin', label: 'Check-in' },
  { to: '/workouts', label: 'Workouts' },
  { to: '/plans', label: 'Plans' },
  { to: '/progress', label: 'Progress' },
  { to: '/recipes', label: 'Recipes' },
  { to: '/data', label: 'Data' },
] as const;

/**
 * The routes that draw the Helios workout surfaces at 1440 with two columns.
 *
 * This is an explicit allowlist, not a `/workouts` path prefix: a prefix would
 * silently widen every future sub-route (a plan editor, a session deep link,
 * anything someone adds under /workouts) with no one deciding that it should be
 * wide. Adding a wide surface means adding its route id below — and the test in
 * nav.test.ts fails for a route that is wide only by accident.
 *
 * Route ids are TanStack's file-route ids, so the `workouts_` segments are the
 * pathless-parent escape from `workouts_.equipment.tsx` (path /workouts/equipment).
 */
export const WIDE_SHELL_ROUTE_IDS = [
  '/workouts',
  '/workouts_/equipment',
  '/workouts_/exercise/$exerciseId',
  // the #history region's own address (owner card, 2026-12-13): same surface,
  // so it stays full-bleed with the page it belongs to
  '/workouts_/history',
] as const;

/** Whether any matched route id draws a wide (1440, two-column) shell. */
export function isWideShellRoute(routeIds: readonly string[]): boolean {
  return routeIds.some((id) => (WIDE_SHELL_ROUTE_IDS as readonly string[]).includes(id));
}
