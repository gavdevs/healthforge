import { createRootRoute, Outlet, useRouterState } from '@tanstack/react-router';

import { AppMasthead } from '../components/AppMasthead';
import { isWideShellRoute } from '../lib/nav';
import '../target-line.css';

export const Route = createRootRoute({
  component: RootLayout,
});

/**
 * The app shell: one masthead, one main, on every route.
 *
 * Navigation is drawn here and nowhere else (see `AppMasthead`), so every route
 * — the diary, the Helios workout surfaces, the phone-first pages — gets the
 * same header and nothing has to remember to draw one. The shell spans the
 * viewport; only the page content is capped, and which pages are capped is
 * `lib/nav`'s explicit allowlist, not a path prefix:
 *
 * - the diary brings its own `.target-dashboard` column and dark palette, so the
 *   shell class here is what gives it its tokens;
 * - the four Helios surfaces are full-bleed (`.hw-page` supplies the gutter);
 * - every other page keeps the phone-first `max-w-2xl` column.
 *
 * The header is in normal flow, so `<main>` starts below it by construction —
 * there is no offset to keep in sync and no fixed bar for content to sit under.
 */
export function RootLayout(): React.ReactElement {
  const dashboard = useRouterState({
    select: ({ matches }) => matches.some((match) => match.routeId === '/diary'),
  });
  const wideShell = useRouterState({
    select: ({ matches }) => isWideShellRoute(matches.map((match) => match.routeId)),
  });

  return (
    <div className={dashboard ? 'target-line-shell' : 'flex min-h-dvh w-full flex-col'}>
      <AppMasthead />
      {/* `tabIndex={-1}` is the skip link's landing: the fragment moves focus to
          <main> itself, so the next Tab continues inside the page and not at the
          top of the header again. */}
      <main id="main" tabIndex={-1} className={dashboard ? undefined : 'flex-1'}>
        {dashboard ? (
          <Outlet />
        ) : (
          <div className={wideShell ? 'w-full' : 'mx-auto w-full max-w-2xl'}>
            <Outlet />
          </div>
        )}
      </main>
    </div>
  );
}
